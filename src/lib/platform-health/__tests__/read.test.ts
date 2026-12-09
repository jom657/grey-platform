/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findMany: jest.fn() },
    clientAccount: { groupBy: jest.fn(), findMany: jest.fn() },
    platformIssue: { findMany: jest.fn() },
    agencyConnection: { findMany: jest.fn() },
    platformConnection: { findMany: jest.fn() },
  },
}));
const senderMock = jest.fn();
jest.mock("@/lib/platform/sender", () => ({ senderStatesForAgencies: (...a: unknown[]) => senderMock(...a) }));

import prisma from "@/lib/prisma";
import { fixHrefFor, readHealth } from "../read";

const p = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const SINCE = new Date("2026-12-01T00:00:00Z");

const issue = (n: number, over: Record<string, unknown> = {}) => ({
  id: `i${n}`,
  kind: "LOGIN_BROKEN",
  agencyId: "a1",
  clientAccountId: null,
  message: `problem ${n}`,
  fixHref: "/admin/agencies/a1",
  adminOnlyFix: false,
  subjectKey: `login:AgencyConnection:x${n}`,
  firstSeenAt: SINCE,
  ...over,
});

const PAST = new Date(Date.now() - 30 * 86_400_000);
const agency = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  kind: "WHITE_LABEL",
  replyToEmail: "reply@example.test",
  clientEmailStartsAt: PAST,
  ...over,
});
/** Agencies with at least one active analytics id (the "has sources" query). */
let withSources: string[] = [];

beforeEach(() => {
  jest.clearAllMocks();
  p.agency.findMany.mockResolvedValue([agency("a1", "Alpha"), agency("a2", "Beta")]);
  p.clientAccount.groupBy.mockResolvedValue([{ agencyId: "a1", _count: { _all: 4 } }]);
  withSources = ["a1"];
  p.clientAccount.findMany.mockImplementation(async (args: { distinct?: string[] }) =>
    args.distinct ? withSources.map((agencyId) => ({ agencyId })) : [{ id: "c1", businessName: "Acme Plumbing" }],
  );
  p.platformIssue.findMany.mockResolvedValue([]);
  p.agencyConnection.findMany.mockResolvedValue([]);
  p.platformConnection.findMany.mockResolvedValue([]);
  senderMock.mockResolvedValue(
    new Map([
      ["a1", { kind: "AGENCY_GMAIL" }],
      ["a2", { kind: "NONE", reason: "x" }],
    ]),
  );
});

describe("readHealth", () => {
  it("groups by agency and kind and caps 10 per group with a more count", async () => {
    p.platformIssue.findMany.mockResolvedValue([
      ...Array.from({ length: 13 }, (_, i) => issue(i)),
      issue(100, { kind: "ANALYTICS_FAILING" }),
      issue(101, { agencyId: "a2" }),
    ]);
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    const g = h.needsAttention.find((x) => x.agencyId === "a1" && x.kind === "LOGIN_BROKEN")!;
    expect(g.items).toHaveLength(10);
    expect(g.more).toBe(3);
    expect(h.needsAttention).toHaveLength(3);
    expect(h.needsAttention.find((x) => x.agencyId === "a1" && x.kind === "ANALYTICS_FAILING")!.more).toBe(0);
    expect(h.needsAttention.find((x) => x.agencyId === "a2")!.agencyName).toBe("Beta");
  });

  it("gives a MEMBER null fixHref on admin-only items, an ADMIN the link", async () => {
    p.platformIssue.findMany.mockResolvedValue([issue(1, { adminOnlyFix: true }), issue(2)]);
    const member = await readHealth({ agencyId: null, role: "MEMBER" });
    expect(member.needsAttention[0].items.map((i) => i.fixHref)).toEqual([null, "/admin/agencies/a1"]);
    const admin = await readHealth({ agencyId: null, role: "ADMIN" });
    expect(admin.needsAttention[0].items[0].fixHref).toBe("/admin/agencies/a1");
  });

  it("limits rows to the scoped agency", async () => {
    await readHealth({ agencyId: "a1", role: "ADMIN" });
    expect(p.agency.findMany.mock.calls[0][0].where).toEqual({ id: "a1" });
    // Platform-level rows (no agency) are read too, and kept only when they affect a1.
    expect(p.platformIssue.findMany.mock.calls[0][0].where).toEqual({ resolvedAt: null, OR: [{ agencyId: "a1" }, { agencyId: null }] });
  });

  it("lists an agency with zero clients as not set up with zero counts", async () => {
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    const beta = h.agencies.find((a) => a.id === "a2")!;
    expect(beta).toMatchObject({ clients: 0, logins: 0, analytics: 0, automations: 0, setUp: false });
    expect(h.agencies.find((a) => a.id === "a1")).toMatchObject({ clients: 4, setUp: true });
  });

  it("counts open problems per column and names the client", async () => {
    p.platformIssue.findMany.mockResolvedValue([
      issue(1),
      issue(2, { kind: "ANALYTICS_STALE", clientAccountId: "c1" }),
      issue(3, { kind: "AUTOMATION_FAILED" }),
    ]);
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    expect(h.agencies.find((a) => a.id === "a1")).toMatchObject({ logins: 1, analytics: 1, automations: 1 });
    const stale = h.needsAttention.find((x) => x.kind === "ANALYTICS_STALE")!;
    expect(stale.items[0].clientName).toBe("Acme Plumbing");
    expect(h.openCount).toBe(3);
  });

  it("leaves client email setup out of the problems, but keeps the agency's email state", async () => {
    p.platformIssue.findMany.mockResolvedValue([
      issue(1),
      issue(2, { kind: "CLIENT_EMAIL_OFF", agencyId: "a2", subjectKey: "sender:a2", message: "Client email is off: x" }),
    ]);
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    expect(h.openCount).toBe(1);
    expect(h.needsAttention.map((g) => g.kind)).toEqual(["LOGIN_BROKEN"]);
    expect(h.needsAttention[0].items[0].subjectKey).toBe("login:AgencyConnection:x1");
    expect(h.agencies.find((a) => a.id === "a2")!.clientEmail).toBe("OFF");
  });

  it("maps the client email state", async () => {
    const future = new Date(Date.now() + 5 * 86_400_000);
    p.agency.findMany.mockResolvedValue([
      agency("a1", "Alpha", { clientEmailStartsAt: future }),
      agency("a2", "Beta", { clientEmailStartsAt: null }),
      agency("a3", "Gamma", { clientEmailStartsAt: new Date(Date.now() - 86_400_000) }),
    ]);
    senderMock.mockResolvedValue(
      new Map([
        ["a1", { kind: "AGENCY_GMAIL" }],
        ["a2", { kind: "NONE" }],
        ["a3", { kind: "GREY_AS_AGENCY" }],
      ]),
    );
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    const by = Object.fromEntries(h.agencies.map((a) => [a.id, a]));
    expect(by.a1).toMatchObject({ clientEmail: "NOTICE", noticeEndsAt: future });
    expect(by.a2).toMatchObject({ clientEmail: "OFF", noticeEndsAt: null });
    expect(by.a3).toMatchObject({ clientEmail: "ON", noticeEndsAt: null });
  });

  it("puts platform-level problems in a Platform group", async () => {
    p.platformIssue.findMany.mockResolvedValue([
      issue(1, { kind: "GREY_NOT_CONNECTED", agencyId: null }),
      issue(2, { kind: "LOGIN_BROKEN", agencyId: null, subjectKey: "login:PlatformConnection:pc1" }),
      issue(3, { kind: "ANALYTICS_FAILING", agencyId: null, subjectKey: "analytics:store" }),
    ]);
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    expect(h.needsAttention.map((g) => g.agencyName)).toEqual(["Platform", "Platform", "Platform"]);
  });

  it("own Gmail with no reply-to is OFF with the reason; a sender with no notice yet is OFF, notice not started", async () => {
    p.agency.findMany.mockResolvedValue([agency("a1", "Alpha", { replyToEmail: null }), agency("a2", "Beta", { clientEmailStartsAt: null })]);
    senderMock.mockResolvedValue(
      new Map([
        ["a1", { kind: "AGENCY_GMAIL" }],
        ["a2", { kind: "GREY_AS_AGENCY" }],
      ]),
    );
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    const by = Object.fromEntries(h.agencies.map((a) => [a.id, a]));
    expect(by.a1).toMatchObject({ clientEmail: "OFF", clientEmailReason: "Agency has no reply-to address for client email" });
    expect(by.a2).toMatchObject({ clientEmail: "OFF", clientEmailReason: "notice not started" });
  });

  it("a MEMBER gets no Fix link to pages only ADMIN and MANAGER can open", async () => {
    p.platformIssue.findMany.mockResolvedValue([
      issue(1, { fixHref: "/analytics/clients" }),
      issue(2, { fixHref: "/automations/blog" }),
      issue(3, { fixHref: "/tools/content" }),
    ]);
    const member = await readHealth({ agencyId: null, role: "MEMBER" });
    expect(member.needsAttention[0].items.map((i) => i.fixHref)).toEqual([null, null, "/tools/content"]);
    const manager = await readHealth({ agencyId: null, role: "MANAGER" });
    expect(manager.needsAttention[0].items.map((i) => i.fixHref)).toEqual(["/analytics/clients", "/automations/blog", "/tools/content"]);
  });
});

// Review Focus #5 under an agency scope (final review I1): platform-level
// problems that affect the scoped agency show in a Platform group and count
// against it, so the page never reads "All clear" or "OK" while it is affected.
describe("readHealth under an agency scope", () => {
  const grey = issue(50, { kind: "GREY_NOT_CONNECTED", agencyId: null, subjectKey: "grey:GOOGLE", message: "Grey Google account is not connected" });
  const fetchOff = issue(51, { kind: "ANALYTICS_STALE", agencyId: null, subjectKey: "stale:fetch-off", message: "Analytics fetch is off" });

  beforeEach(() => {
    p.agency.findMany.mockResolvedValue([agency("a1", "Alpha")]);
  });

  it("grey account down and the agency relies on it (own Gmail only): Platform group, Logins counts it, never all clear", async () => {
    p.platformIssue.findMany.mockResolvedValue([grey]);
    p.agencyConnection.findMany.mockResolvedValue([{ agencyId: "a1", service: "GOOGLE_GMAIL" }]);
    const h = await readHealth({ agencyId: "a1", role: "ADMIN" });
    expect(h.openCount).toBe(1);
    expect(h.needsAttention).toEqual([expect.objectContaining({ agencyId: null, agencyName: "Platform", kind: "GREY_NOT_CONNECTED" })]);
    expect(h.agencies[0]).toMatchObject({ id: "a1", logins: 1 });
  });

  it("grey account down but the agency has its own login for every service the grey account covers: not affected", async () => {
    p.agency.findMany.mockResolvedValue([agency("a1", "Alpha", { kind: "HOUSE" })]);
    p.platformIssue.findMany.mockResolvedValue([grey]);
    p.agencyConnection.findMany.mockResolvedValue(
      ["GOOGLE_GBP", "GOOGLE_GA", "GOOGLE_GSC", "GOOGLE_GMAIL", "GOOGLE_DRIVE"].map((service) => ({ agencyId: "a1", service })),
    );
    const h = await readHealth({ agencyId: "a1", role: "ADMIN" });
    expect(h.openCount).toBe(0);
    expect(h.needsAttention).toEqual([]);
    expect(h.agencies[0].logins).toBe(0);
  });

  it("a white-label agency with its own Drive (and every other grey service) is not affected", async () => {
    p.platformIssue.findMany.mockResolvedValue([grey]);
    p.agencyConnection.findMany.mockResolvedValue(
      ["GOOGLE_GBP", "GOOGLE_GA", "GOOGLE_GSC", "GOOGLE_GMAIL", "GOOGLE_DRIVE"].map((service) => ({ agencyId: "a1", service })),
    );
    const h = await readHealth({ agencyId: "a1", role: "ADMIN" });
    expect(h.openCount).toBe(0);
  });

  it("analytics fetch off: every stale source counts against an agency with sources (Analytics column, not OK)", async () => {
    p.platformIssue.findMany.mockResolvedValue([fetchOff]);
    const h = await readHealth({ agencyId: "a1", role: "ADMIN" });
    expect(h.openCount).toBe(1);
    expect(h.needsAttention[0]).toMatchObject({ agencyName: "Platform", kind: "ANALYTICS_STALE" });
    expect(h.agencies[0].analytics).toBe(1);
  });

  it("analytics fetch off does not touch an agency with no analytics sources", async () => {
    withSources = [];
    p.platformIssue.findMany.mockResolvedValue([fetchOff]);
    const h = await readHealth({ agencyId: "a1", role: "ADMIN" });
    expect(h.openCount).toBe(0);
    expect(h.agencies[0].analytics).toBe(0);
  });

  it("unscoped, the agency columns count platform problems for every agency they affect", async () => {
    p.agency.findMany.mockResolvedValue([agency("a1", "Alpha"), agency("a2", "Beta")]);
    withSources = ["a1", "a2"];
    p.platformIssue.findMany.mockResolvedValue([grey, fetchOff]);
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    expect(h.openCount).toBe(2);
    for (const a of h.agencies) expect(a).toMatchObject({ logins: 1, analytics: 1 });
  });

  it("a team automation with no client never shows under an agency scope", async () => {
    p.platformIssue.findMany.mockResolvedValue([issue(60, { kind: "AUTOMATION_FAILED", agencyId: null, subjectKey: "run:none:auto1" })]);
    const h = await readHealth({ agencyId: "a1", role: "ADMIN" });
    expect(h.openCount).toBe(0);
    const all = await readHealth({ agencyId: null, role: "ADMIN" });
    expect(all.needsAttention[0].agencyName).toBe("No client");
  });
});

describe("fixHrefFor and the agency tool links (Task 10 M3)", () => {
  it("every team role keeps a Fix link that opens an agency's portal tool page", () => {
    for (const role of ["ADMIN", "MANAGER", "MEMBER"] as const) {
      expect(fixHrefFor(role, "/admin/agencies/agA/tools/content", false)).toBe("/admin/agencies/agA/tools/content");
    }
  });
});
