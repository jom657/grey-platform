// Run lifecycle against a tiny in-memory Prisma fake (only the calls run.ts makes).
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped fake rows
type Row = Record<string, any>;
const tables: Record<string, Row[]> = { videoProject: [], videoRun: [], videoMessage: [], videoVersion: [], videoSource: [] };
let seq = 0;
const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, v]) => {
    const cell = row[k] ?? null; // Prisma stores omitted optional columns as null
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("in" in v) return v.in.includes(cell);
      if ("not" in v) return cell !== v.not;
      if ("gte" in v) return cell >= v.gte;
    }
    return cell === v;
  });
const model = (name: string) => ({
  create: jest.fn(async ({ data }: { data: Row }) => {
    const row = { id: `${name}-${++seq}`, createdAt: new Date(Date.now() + seq), ...data };
    tables[name].push(row);
    return row;
  }),
  findUnique: jest.fn(async ({ where }: { where: Row }) => tables[name].find((r) => matches(r, where)) ?? null),
  findFirst: jest.fn(async ({ where, orderBy }: { where?: Row; orderBy?: Row }) => {
    const rows = tables[name].filter((r) => matches(r, where));
    if (orderBy) {
      const [[k, dir]] = Object.entries(orderBy);
      rows.sort((a, b) => (a[k] > b[k] ? 1 : -1) * (dir === "desc" ? -1 : 1));
    }
    return rows[0] ?? null;
  }),
  findMany: jest.fn(async ({ where }: { where?: Row } = {}) =>
    tables[name].filter((r) => matches(r, where)).sort((a, b) => a.createdAt - b.createdAt)
  ),
  update: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
    const row = tables[name].find((r) => matches(r, where))!;
    Object.assign(row, data);
    return row;
  }),
  updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
    const rows = tables[name].filter((r) => matches(r, where));
    rows.forEach((r) => Object.assign(r, data));
    return { count: rows.length };
  }),
});

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    videoProject: model("videoProject"),
    videoRun: model("videoRun"),
    videoMessage: model("videoMessage"),
    videoVersion: model("videoVersion"),
    videoSource: model("videoSource"),
    clientAccount: { findUnique: jest.fn(async () => null) },
  },
}));
jest.mock("@/lib/video-editor/limits", () => ({ checkRunAllowed: jest.fn() }));
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
jest.mock("@/lib/agents/skills/run-broadcaster", () => ({ broadcastRunEvent: jest.fn() }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn(async () => undefined) }));
jest.mock("@/lib/video-editor/brand", () => ({ resolveClientBrand: jest.fn() }));

import { checkRunAllowed } from "@/lib/video-editor/limits";
import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { notifyDiscord } from "@/lib/notifications/discord";
import { resolveClientBrand } from "@/lib/video-editor/brand";
import { finishRun, hashToken, isRunStale, runForToken, submitTurn, sweepStaleRuns } from "@/lib/video-editor/run";

const allowed = checkRunAllowed as jest.Mock;
const sidecar = runSidecarPrompt as jest.Mock;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  for (const k of Object.keys(tables)) tables[k] = [];
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_APP_URL = "https://app.magnetos.io";
  allowed.mockResolvedValue({ ok: true, used: 0, cap: 20 });
  sidecar.mockImplementation(() => new Promise(() => undefined)); // runs "forever" unless a test resolves
  tables.videoProject.push({
    id: "p1",
    title: "Roof promo",
    status: "IDLE",
    settings: { aspectRatio: "9:16", targetSeconds: 30, style: null, captionStyle: null, music: true },
    instructions: null,
    referenceUrl: null,
    allowPaid: false,
    clientAccountId: null,
    presetId: null,
    preset: null,
    outputDriveFolderId: "out",
  });
  tables.videoSource.push({ id: "s1", projectId: "p1", driveFileId: "f1", name: "a.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "IMAGE", folder: "", included: true });
});

it("queues a message sent while a run is active and runs all pending messages as one turn", async () => {
  const first = await submitTurn("p1", { userId: "u", message: "Start the video." });
  expect(first.started).toBe(true);
  expect(sidecar).toHaveBeenCalledTimes(1);

  expect(await submitTurn("p1", { userId: "u", message: "Make the intro shorter." })).toEqual({ started: false, pending: true });
  expect(await submitTurn("p1", { userId: "u", message: "Use the roof shot." })).toEqual({ started: false, pending: true });
  expect(sidecar).toHaveBeenCalledTimes(1);

  tables.videoVersion.push({ id: "v1", projectId: "p1", runId: first.runId, number: 1 });
  await finishRun(first.runId!, "Done.\nOK v1 draft");
  await flush();
  expect(sidecar).toHaveBeenCalledTimes(2);
  const prompt = sidecar.mock.calls[1][0].prompt as string;
  expect(prompt).toContain("Make the intro shorter.");
  expect(prompt).toContain("Use the roof shot.");
  expect(prompt).toContain("version number 2");
  expect(sidecar.mock.calls[1][0]).toMatchObject({ skillName: "video-editor", workspace: "video-editor", projectId: "p1" });
});

it("never starts two runs for one project, even when messages arrive at the same moment", async () => {
  const results = await Promise.all([
    submitTurn("p1", { userId: "u", message: "A" }),
    submitTurn("p1", { userId: "u2", message: "B" }),
  ]);
  expect(sidecar).toHaveBeenCalledTimes(1);
  expect(tables.videoRun.filter((r) => r.status === "RUNNING")).toHaveLength(1);
  expect(results.filter((r) => r.pending)).toHaveLength(1);
});

it("fails a stale run so the project can run again", async () => {
  const { runId } = await submitTurn("p1", { userId: "u", message: "Start." });
  const run = tables.videoRun.find((r) => r.id === runId)!;
  run.renderStartedAt = new Date(Date.now() - 71 * 60_000);
  await sweepStaleRuns("p1");
  expect(run.status).toBe("FAILED");
  expect(run.error).toBe("The run stopped responding (sidecar restart or timeout)");
  expect(tables.videoProject[0].status).toBe("FAILED");
  const next = await submitTurn("p1", { userId: "u", message: "Try again." });
  expect(next.started).toBe(true);
});

it("explains a usage-limit failure in plain words", async () => {
  const { runId } = await submitTurn("p1", { userId: "u", message: "Start." });
  await finishRun(runId!, "ERROR: You've hit your usage limit · resets 5pm");
  const run = tables.videoRun.find((r) => r.id === runId)!;
  expect(run.error).toBe("Claude usage limit reached, try later");
  expect(tables.videoMessage.find((m) => m.role === "ASSISTANT")!.content).toBe("Run failed: Claude usage limit reached, try later");
});

it("an OK reply without a delivered version counts as failed", async () => {
  const { runId } = await submitTurn("p1", { userId: "u", message: "Start." });
  await finishRun(runId!, "OK done");
  expect(tables.videoRun.find((r) => r.id === runId)!.status).toBe("FAILED");
});

it("refuses at the daily cap without creating a run", async () => {
  allowed.mockResolvedValue({ ok: false, reason: "Daily limit reached (20/20), resets at midnight PHT", used: 20, cap: 20 });
  await expect(submitTurn("p1", { userId: "u", message: "Start." })).rejects.toThrow("Daily limit reached (20/20), resets at midnight PHT");
  expect(tables.videoRun).toHaveLength(0);
  expect(sidecar).not.toHaveBeenCalled();
});

it("restarts the clocks on the dequeued frame and logs queue position", async () => {
  const { runId } = await submitTurn("p1", { userId: "u", message: "Start." });
  const onFrame = sidecar.mock.calls[0][0].onFrame as (f: object) => void;
  const run = tables.videoRun.find((r) => r.id === runId)!;
  const before = run.tokenExpiresAt.getTime();
  onFrame({ type: "queued", ahead: 1 });
  await flush();
  expect(tables.videoMessage.some((m) => m.role === "SYSTEM" && m.content === "Queued, 1 ahead")).toBe(true);
  await new Promise((r) => setTimeout(r, 5));
  onFrame({ type: "dequeued" });
  await flush();
  expect(run.renderStartedAt).toBeInstanceOf(Date);
  expect(run.tokenExpiresAt.getTime()).toBeGreaterThan(before);
});

it("only honours the right token while the run is running", async () => {
  tables.videoRun.push({ id: "r9", projectId: "p1", status: "RUNNING", tokenHash: hashToken("good"), tokenExpiresAt: new Date(Date.now() + 60_000) });
  expect(await runForToken("r9", "good")).not.toBeNull();
  expect(await runForToken("r9", "bad")).toBeNull();
  expect(await runForToken("r9", null)).toBeNull();
  tables.videoRun[0].tokenExpiresAt = new Date(Date.now() - 1);
  expect(await runForToken("r9", "good")).toBeNull();
  tables.videoRun[0].tokenExpiresAt = new Date(Date.now() + 60_000);
  tables.videoRun[0].status = "DONE";
  expect(await runForToken("r9", "good")).toBeNull();
});

it("judges staleness from the render start, or 3h while queued", () => {
  const ago = (m: number) => new Date(Date.now() - m * 60_000);
  expect(isRunStale({ status: "RUNNING", createdAt: ago(120), renderStartedAt: ago(30) })).toBe(false);
  expect(isRunStale({ status: "RUNNING", createdAt: ago(120), renderStartedAt: ago(71) })).toBe(true);
  expect(isRunStale({ status: "RUNNING", createdAt: ago(170), renderStartedAt: null })).toBe(false);
  expect(isRunStale({ status: "RUNNING", createdAt: ago(181), renderStartedAt: null })).toBe(true);
  expect(isRunStale({ status: "DONE", createdAt: ago(999), renderStartedAt: null })).toBe(false);
});

it("posts the outcome to Discord", async () => {
  const { runId } = await submitTurn("p1", { userId: "u", message: "Start." });
  tables.videoVersion.push({ id: "v1", projectId: "p1", runId, number: 1 });
  await finishRun(runId!, "OK v1 ready");
  expect(notifyDiscord).toHaveBeenCalledTimes(1);
  const [channel, payload] = (notifyDiscord as jest.Mock).mock.calls[0];
  expect(channel).toBe("video-editor");
  expect(JSON.stringify(payload)).toContain("Roof promo");
  expect(JSON.stringify(payload)).toContain("https://app.magnetos.io/tools/video/p1");
});

it("resolves the client brand with detection, puts it in the prompt and notes a failed detection", async () => {
  tables.videoProject[0].clientAccountId = "ca1";
  (resolveClientBrand as jest.Mock).mockResolvedValue({
    colors: [], logoUrl: null, businessName: "Acme Roofing", website: "https://acme.com", phone: null, detectFailed: true,
    roles: { bg: "#0F172A", bg2: "#1E293B", accent: "#38BDF8", text: "#FFFFFF", muted: "#B7BAC2", onAccent: "#111111" },
    source: { colors: "none", logo: "none" },
  });
  await submitTurn("p1", { userId: "u", message: "Start." });
  expect(resolveClientBrand).toHaveBeenCalledWith("ca1", { detect: true });
  expect(sidecar.mock.calls[0][0].prompt).toContain("- Business name: Acme Roofing");
  expect(tables.videoMessage.some((m) => m.role === "SYSTEM" && m.content === "Couldn't read the brand from https://acme.com; add the logo and brand colours in the project's Client Details.")).toBe(true);
});

it("a brand lookup error does not stop the run", async () => {
  tables.videoProject[0].clientAccountId = "ca1";
  (resolveClientBrand as jest.Mock).mockRejectedValue(new Error("db down"));
  const r = await submitTurn("p1", { userId: "u", message: "Start." });
  expect(r.started).toBe(true);
  expect(sidecar.mock.calls[0][0].prompt).not.toContain("\nBRAND\n");
});
