/**
 * @jest-environment node
 */
// Reconcile engine (operator console Task 3), unit level: collectors and
// Prisma are mocked. The real-database behaviour is reconcile.integration.test.ts.
import type { IssueDraft } from "../collect";

const collectMock = jest.fn();
const runMock = jest.fn();
jest.mock("../collect", () => ({
  ...jest.requireActual("../collect"),
  collectIssuesDetailed: (...a: unknown[]) => collectMock(...a),
  collectAutomationRun: (...a: unknown[]) => runMock(...a),
  collectIssues: async () => (await collectMock()).drafts,
}));

const prismaMock = {
  platformIssue: {
    findMany: jest.fn(),
    createMany: jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
    updateMany: jest.fn(async () => ({ count: 0 })),
    aggregate: jest.fn(),
  },
  $executeRaw: jest.fn(async () => 0),
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

import { ensureFreshIssues, planReconcile, reconcileIssues, reconcileSubjects, __resetHealthForTests } from "../reconcile";

const NOW = new Date("2026-12-03T12:00:00.000Z");
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

const draft = (subjectKey: string, over: Partial<IssueDraft> = {}): IssueDraft => ({
  kind: "LOGIN_BROKEN",
  agencyId: "agA",
  clientAccountId: null,
  subjectKey,
  message: "Google login broken: refresh refused",
  fixHref: null,
  adminOnlyFix: false,
  ...over,
});

type Row = {
  id: string;
  subjectKey: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  resolvedAt: Date | null;
  lastAlertedAt: Date | null;
};
const row = (subjectKey: string, over: Partial<Row> = {}): Row => ({
  id: `id_${subjectKey}`,
  subjectKey,
  firstSeenAt: minsAgo(600),
  lastSeenAt: minsAgo(20),
  resolvedAt: null,
  lastAlertedAt: null,
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  __resetHealthForTests();
  prismaMock.platformIssue.findMany.mockResolvedValue([]);
  prismaMock.platformIssue.aggregate.mockResolvedValue({ _max: { lastSeenAt: null } });
  collectMock.mockResolvedValue({ drafts: [], failedPrefixes: [] });
  runMock.mockResolvedValue([]);
});

describe("reconcileIssues", () => {
  it("a new draft opens one row", async () => {
    collectMock.mockResolvedValue({ drafts: [draft("login:ClientConnection:c1")], failedPrefixes: [] });
    const r = await reconcileIssues(NOW);
    expect(r).toEqual({ opened: 1, resolved: 0, open: 1 });
    expect(prismaMock.platformIssue.createMany).toHaveBeenCalledTimes(1);
    const data = (prismaMock.platformIssue.createMany.mock.calls[0] as unknown as [{ data: Record<string, unknown>[] }])[0].data;
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ subjectKey: "login:ClientConnection:c1", kind: "LOGIN_BROKEN", firstSeenAt: NOW, lastSeenAt: NOW });
  });

  it("a missing draft resolves its open row", async () => {
    prismaMock.platformIssue.findMany.mockResolvedValue([row("sender:agB")]);
    const r = await reconcileIssues(NOW);
    expect(r).toEqual({ opened: 0, resolved: 1, open: 0 });
    expect(prismaMock.platformIssue.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["id_sender:agB"] }, resolvedAt: null },
      data: { resolvedAt: NOW },
    });
    expect(prismaMock.platformIssue.createMany).not.toHaveBeenCalled();
  });

  it("does not resolve rows of a collector that failed", async () => {
    prismaMock.platformIssue.findMany.mockResolvedValue([row("analytics:12"), row("sender:agB")]);
    collectMock.mockResolvedValue({ drafts: [], failedPrefixes: ["analytics:", "stale:"] });
    const r = await reconcileIssues(NOW);
    expect(r.resolved).toBe(1);
    expect(prismaMock.platformIssue.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["id_sender:agB"] }, resolvedAt: null } }),
    );
  });
});

describe("planReconcile", () => {
  it("a draft that reappears within 1 h keeps firstSeenAt and lastAlertedAt", () => {
    const first = minsAgo(300);
    const alerted = minsAgo(200);
    const p = planReconcile([row("run:c1:a1", { firstSeenAt: first, resolvedAt: minsAgo(30), lastAlertedAt: alerted })], [draft("run:c1:a1")], NOW);
    expect(p.create).toHaveLength(0);
    expect(p.touch).toHaveLength(1);
    expect(p.touch[0]).toMatchObject({ firstSeenAt: first, lastAlertedAt: alerted, reopened: true });
    expect(p.resolveIds).toEqual([]);
  });

  it("a draft that reappears after more than 1 h starts over", () => {
    const p = planReconcile(
      [row("run:c1:a1", { firstSeenAt: minsAgo(900), resolvedAt: minsAgo(61), lastAlertedAt: minsAgo(800) })],
      [draft("run:c1:a1")],
      NOW,
    );
    expect(p.touch[0]).toMatchObject({ firstSeenAt: NOW, lastAlertedAt: null, reopened: true });
  });

  it("an open row that is still present keeps its times", () => {
    const first = minsAgo(900);
    const p = planReconcile([row("grey:GOOGLE", { firstSeenAt: first })], [draft("grey:GOOGLE", { agencyId: null })], NOW);
    expect(p.touch[0]).toMatchObject({ firstSeenAt: first, reopened: false });
    expect(p.resolveIds).toEqual([]);
  });

  it("duplicate drafts for one subject become one row", () => {
    const p = planReconcile([], [draft("login:Agency:agA"), draft("login:Agency:agA")], NOW);
    expect(p.create).toHaveLength(1);
  });
});

describe("ensureFreshIssues", () => {
  it("two concurrent calls run reconcile once", async () => {
    let release: () => void = () => {};
    collectMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ drafts: [], failedPrefixes: [] });
        }),
    );
    const a = ensureFreshIssues();
    const b = ensureFreshIssues();
    // Let both calls reach the collector (or wait on the first one).
    for (let i = 0; i < 10; i++) await Promise.resolve();
    release();
    await Promise.all([a, b]);
    expect(collectMock).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the last reconcile is under 15 minutes old (boot: max lastSeenAt)", async () => {
    prismaMock.platformIssue.aggregate.mockResolvedValue({ _max: { lastSeenAt: new Date(Date.now() - 5 * 60_000) } });
    await ensureFreshIssues();
    expect(collectMock).not.toHaveBeenCalled();
  });

  it("does nothing right after a reconcile in this process", async () => {
    await reconcileIssues();
    collectMock.mockClear();
    await ensureFreshIssues();
    expect(collectMock).not.toHaveBeenCalled();
    expect(prismaMock.platformIssue.aggregate).not.toHaveBeenCalled();
  });

  it("a failed run backs off for a minute instead of retrying on every page view (review M5)", async () => {
    prismaMock.platformIssue.aggregate.mockResolvedValue({ _max: { lastSeenAt: null } });
    collectMock.mockRejectedValueOnce(new Error("db down"));
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    await ensureFreshIssues();
    await ensureFreshIssues();
    err.mockRestore();
    expect(collectMock).toHaveBeenCalledTimes(1);
  });

  it("runs when the data is older than 15 minutes", async () => {
    prismaMock.platformIssue.aggregate.mockResolvedValue({ _max: { lastSeenAt: new Date(Date.now() - 16 * 60_000) } });
    await ensureFreshIssues();
    expect(collectMock).toHaveBeenCalledTimes(1);
  });
});

// Final review I3: Fix actions re-check their own subjects right away.
describe("reconcileSubjects", () => {
  const scoped = (subjectKey: string, over: Partial<{ agencyId: string | null; clientAccountId: string | null }> = {}) => ({
    ...row(subjectKey),
    agencyId: "agA",
    clientAccountId: null,
    ...over,
  });

  it("an agency selector resolves that agency's fixed login and runs only the collectors it names", async () => {
    prismaMock.platformIssue.findMany.mockResolvedValue([
      scoped("login:AgencyConnection:ac1"),
      scoped("login:AgencyConnection:other", { agencyId: "agB" }),
    ]);
    collectMock.mockResolvedValue({ drafts: [draft("login:AgencyConnection:other", { agencyId: "agB" })], failedPrefixes: [] });
    await reconcileSubjects([{ part: "logins", agencyId: "agA" }]);
    expect(collectMock).toHaveBeenCalledWith(expect.any(Date), ["logins"]);
    expect(prismaMock.platformIssue.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["id_login:AgencyConnection:ac1"] }, resolvedAt: null } }),
    );
    // Agency B's row is outside the selector: neither resolved nor touched.
    expect(prismaMock.$executeRaw).not.toHaveBeenCalled();
  });

  it("a subject key re-opens or keeps a row that is still failing, and leaves others alone", async () => {
    prismaMock.platformIssue.findMany.mockResolvedValue([scoped("sender:agA"), scoped("sender:agB", { agencyId: "agB" })]);
    collectMock.mockResolvedValue({ drafts: [draft("sender:agA", { kind: "CLIENT_EMAIL_OFF" })], failedPrefixes: [] });
    await reconcileSubjects(["sender:agA"]);
    expect(collectMock).toHaveBeenCalledWith(expect.any(Date), ["senders"]);
    expect(prismaMock.platformIssue.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it("leaves rows alone when the collector failed", async () => {
    prismaMock.platformIssue.findMany.mockResolvedValue([scoped("sender:agA")]);
    collectMock.mockResolvedValue({ drafts: [], failedPrefixes: ["sender:"] });
    await reconcileSubjects(["sender:agA"]);
    expect(prismaMock.platformIssue.updateMany).not.toHaveBeenCalled();
  });

  it("run: subjects use the single-subject collector, never the full one (N1)", async () => {
    prismaMock.platformIssue.findMany.mockResolvedValue([scoped("run:c1:a1")]);
    await reconcileSubjects(["run:c1:a1"]);
    expect(runMock).toHaveBeenCalledWith("c1", "a1", expect.any(Date));
    expect(collectMock).not.toHaveBeenCalled();
    expect(prismaMock.platformIssue.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["id_run:c1:a1"] }, resolvedAt: null } }),
    );
  });

  it("a bulk of 20 completed runs causes no full collector runs (N1)", async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => reconcileSubjects([`run:c${i}:a1`])));
    expect(collectMock).not.toHaveBeenCalled();
    expect(runMock).toHaveBeenCalledTimes(20);
  });

  it("a run subject with no client key reads 'none' as null (N1)", async () => {
    await reconcileSubjects(["run:none:a1"]);
    expect(runMock).toHaveBeenCalledWith(null, "a1", expect.any(Date));
  });

  it("a failed single-subject read leaves the row alone", async () => {
    prismaMock.platformIssue.findMany.mockResolvedValue([scoped("run:c1:a1")]);
    runMock.mockRejectedValue(new Error("db down"));
    await reconcileSubjects(["run:c1:a1"]).catch(() => {});
    expect(prismaMock.platformIssue.updateMany).not.toHaveBeenCalled();
  });

  it("never overwrites lastAlertedAt with an older or null value (N3)", async () => {
    prismaMock.platformIssue.findMany.mockResolvedValue([scoped("sender:agA")]);
    collectMock.mockResolvedValue({ drafts: [draft("sender:agA", { kind: "CLIENT_EMAIL_OFF" })], failedPrefixes: [] });
    await reconcileSubjects(["sender:agA"]);
    const sql = ((prismaMock.$executeRaw.mock.calls[0] as unknown[])[0] as string[]).join("?");
    expect(sql).toMatch(/"lastAlertedAt"\s*=\s*CASE/);
    expect(sql).toMatch(/GREATEST\(p\."lastAlertedAt"/);
  });
});
