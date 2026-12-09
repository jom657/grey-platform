const db = {
  clientAccount: { findUnique: jest.fn() },
  blogTopic: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn(), count: jest.fn() },
  blogKeywordResearch: { count: jest.fn(), findFirst: jest.fn() },
  blogPost: { findFirst: jest.fn() },
  blogAutomationConfig: { updateMany: jest.fn() },
  blogContentRun: { create: jest.fn(), count: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  automation: { findUnique: jest.fn() },
  notification: { create: jest.fn() },
  user: { findUnique: jest.fn() },
};
jest.mock("@/lib/agencies/features", () => ({
  ...jest.requireActual("@/lib/agencies/features"),
  clientHasFeature: async () => true,
}));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: db }));
jest.mock("@/lib/blog/config", () => ({ getOrCreateBlogConfig: jest.fn() }));
jest.mock("@/lib/blog/run", () => ({
  runBlogSkillFor: jest.fn(),
  sidecarMessage: (s: string, f: string) => `${f} Agent said: ${s}`,
}));
jest.mock("@/lib/automations/run-client", () => ({ activeRunsByClient: jest.fn() }));
jest.mock("@/lib/clients/service-list", () => ({
  readServiceList: (r: { brain: unknown }) => (r.brain ? ["AC Repair"] : []),
}));

import { getOrCreateBlogConfig } from "@/lib/blog/config";
import { runBlogSkillFor } from "@/lib/blog/run";
import { activeRunsByClient } from "@/lib/automations/run-client";
import { blogRunRefusal, CONTENT_RUN_STALE_MS, expireStaleContentRuns, plainRunFailure, readinessOf, retryContentRun, startBlogRun } from "@/lib/blog/content-runs";

const run = runBlogSkillFor as jest.Mock;
const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};
const client = { businessName: "Acme", agencyId: "agA", aiContext: "ctx", website: "acme.com", brain: {}, status: "ACTIVE" };

beforeEach(() => {
  jest.resetAllMocks();
  db.clientAccount.findUnique.mockResolvedValue(client);
  db.blogContentRun.count.mockResolvedValue(0);
  db.blogContentRun.findMany.mockResolvedValue([]);
  db.blogContentRun.create.mockImplementation(async ({ data }) => ({ id: "run1", ...data }));
  db.blogContentRun.updateMany.mockResolvedValue({ count: 1 });
  db.blogTopic.updateMany.mockResolvedValue({ count: 1 });
  db.blogAutomationConfig.updateMany.mockResolvedValue({ count: 1 });
  db.automation.findUnique.mockResolvedValue({ id: "auto" });
  db.notification.create.mockResolvedValue({});
  db.blogKeywordResearch.findFirst.mockResolvedValue(null);
  db.blogTopic.count.mockResolvedValue(0);
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ id: "cfg", approveTopicsFirst: false });
  (activeRunsByClient as jest.Mock).mockResolvedValue(new Map());
  run.mockReturnValue(new Promise(() => {}));
});

const waitingTopic = (status = "QUEUED") => db.blogTopic.findFirst.mockResolvedValue({ id: "t1", topic: "AC repair", status });

it("writes a topic: inserts RUNNING, pins it, returns before the run ends", async () => {
  waitingTopic();
  expect(await startBlogRun("c1", { kind: "WRITE_TOPIC", topicId: "t1" }, "u1")).toEqual({ ok: true, runId: "run1" });
  expect(db.blogContentRun.create.mock.calls[0][0].data).toMatchObject({
    clientAccountId: "c1",
    kind: "WRITE_TOPIC",
    topicId: "t1",
    label: "AC repair",
    startedById: "u1",
    previousTopicStatus: "QUEUED",
  });
  expect(db.blogAutomationConfig.updateMany.mock.calls[0][0].data).toMatchObject({ manualMode: "WRITE", manualTopicId: "t1" });
  expect(db.blogAutomationConfig.updateMany.mock.calls[0][0].data.manualRequestedAt).toBeInstanceOf(Date);
  expect(run).toHaveBeenCalledWith("c1", "Acme");
});

it("a parked topic becomes queued and remembers it", async () => {
  waitingTopic("PARKED");
  await startBlogRun("c1", { kind: "WRITE_TOPIC", topicId: "t1" }, "u1");
  expect(db.blogContentRun.create.mock.calls[0][0].data.previousTopicStatus).toBe("PARKED");
  expect(db.blogTopic.update).toHaveBeenCalledWith({ where: { id: "t1" }, data: { status: "QUEUED" } });
});

it.each([["USED"], [null]])("a topic that isn't waiting (%s) returns GONE", async (status) => {
  db.blogTopic.findFirst.mockResolvedValue(status ? { id: "t1", topic: "x", status } : null);
  const r = await startBlogRun("c1", { kind: "WRITE_TOPIC", topicId: "t1" }, "u1");
  expect(r).toMatchObject({ ok: false, code: "GONE" });
  expect(db.blogContentRun.create).not.toHaveBeenCalled();
});

it("a unique conflict returns BUSY and changes nothing else", async () => {
  waitingTopic("PARKED");
  db.blogContentRun.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
  expect(await startBlogRun("c1", { kind: "WRITE_TOPIC", topicId: "t1" }, "u1")).toEqual({
    ok: false,
    code: "BUSY",
    message: "A post is already being written for this client.",
  });
  expect(db.blogTopic.update).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it("a scheduled run for the client returns BUSY", async () => {
  waitingTopic();
  (activeRunsByClient as jest.Mock).mockResolvedValue(new Map([["c1", new Date()]]));
  expect(await startBlogRun("c1", { kind: "WRITE_TOPIC", topicId: "t1" }, "u1")).toMatchObject({ ok: false, code: "BUSY" });
});

it("three active runs return LIMIT", async () => {
  db.blogContentRun.count.mockResolvedValue(3);
  expect(await startBlogRun("c1", { kind: "WRITE_NEXT" }, "u1")).toEqual({
    ok: false,
    code: "LIMIT",
    message: "3 posts are being written. Try again when one finishes.",
  });
});

it("setup missing or a cancelled client returns SETUP", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ ...client, aiContext: " " });
  expect(await startBlogRun("c1", { kind: "WRITE_NEXT" }, "u1")).toMatchObject({ ok: false, code: "SETUP" });
  db.clientAccount.findUnique.mockResolvedValue({ ...client, status: "ARCHIVED" });
  expect(await startBlogRun("c1", { kind: "WRITE_NEXT" }, "u1")).toMatchObject({ ok: false, code: "SETUP" });
});

it("readinessOf lists what's missing", () => {
  expect(readinessOf({ aiContext: "", website: null, brain: null, status: "ACTIVE" })).toEqual({
    missing: ["AI_CONTEXT", "WEBSITE", "SERVICES"],
    cancelled: false,
  });
  expect(readinessOf({ ...client, status: "ARCHIVED" })).toEqual({ missing: [], cancelled: true });
});

describe("approve topics first with nothing queued", () => {
  beforeEach(() => (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ id: "cfg", approveTopicsFirst: true }));

  it("writeNextRefusal says so without starting a run (Run now checks it before taking the day's run)", async () => {
    const { writeNextRefusal } = jest.requireActual("@/lib/blog/content-runs") as { writeNextRefusal?: (id: string) => Promise<unknown> };
    expect(typeof writeNextRefusal).toBe("function");
    expect(await writeNextRefusal!("c1")).toMatchObject({ ok: false, code: "NEEDS_IDEAS" });
    db.blogKeywordResearch.findFirst.mockResolvedValue({ id: "k9" });
    expect(await writeNextRefusal!("c1")).toMatchObject({ ok: false, code: "LIST_WAITING", researchId: "k9" });
    db.blogTopic.count.mockResolvedValue(2);
    expect(await writeNextRefusal!("c1")).toBeNull();
    expect(db.blogContentRun.create).not.toHaveBeenCalled();
  });

  it("returns NEEDS_IDEAS", async () => {
    expect(await startBlogRun("c1", { kind: "WRITE_NEXT" }, "u1")).toMatchObject({ ok: false, code: "NEEDS_IDEAS" });
  });

  it("returns LIST_WAITING when a list is pending", async () => {
    db.blogKeywordResearch.findFirst.mockResolvedValue({ id: "k9" });
    expect(await startBlogRun("c1", { kind: "WRITE_NEXT" }, "u1")).toMatchObject({ ok: false, code: "LIST_WAITING", researchId: "k9" });
  });
});

it("finding ideas with a list already waiting returns LIST_WAITING", async () => {
  db.blogKeywordResearch.findFirst.mockResolvedValue({ id: "k9" });
  expect(await startBlogRun("c1", { kind: "RESEARCH" }, "u1")).toMatchObject({ ok: false, code: "LIST_WAITING", researchId: "k9" });
});

it("local and research runs set their own manual flags", async () => {
  await startBlogRun("c1", { kind: "WRITE_LOCAL", area: "Hyde Park" }, "u1");
  expect(db.blogAutomationConfig.updateMany.mock.calls[0][0].data).toMatchObject({ manualMode: "LOCAL", manualSeedTopic: "Hyde Park" });
  await startBlogRun("c1", { kind: "RESEARCH", focus: "ducts" }, "u1");
  expect(db.blogAutomationConfig.updateMany.mock.calls[1][0].data).toMatchObject({ manualMode: "RESEARCH", manualSeedTopic: "ducts" });
});

const clearedFlags = { manualRequestedAt: null, manualMode: null, manualSeedTopic: null, manualTopicId: null };

it("finishing with a draft marks DONE, clears flags and notifies the starter", async () => {
  waitingTopic();
  run.mockResolvedValue({ ok: true, summary: "done", startedAt: new Date() });
  db.blogPost.findFirst.mockResolvedValue({ id: "p1", title: "Draft title" });
  await startBlogRun("c1", { kind: "WRITE_TOPIC", topicId: "t1" }, "u1");
  await flush();
  expect(db.blogContentRun.updateMany.mock.calls[0][0]).toMatchObject({
    where: { id: "run1", status: "RUNNING" },
    data: { status: "DONE", blogPostId: "p1" },
  });
  expect(db.blogAutomationConfig.updateMany.mock.calls.at(-1)[0].data).toEqual(clearedFlags);
  expect(db.notification.create.mock.calls[0][0].data).toMatchObject({
    userId: "u1",
    type: "PROJECT_UPDATED",
    title: "Your blog draft is ready",
    // Opens the client's agency's portal Content page (Task 10 M3).
    linkUrl: "/admin/agencies/agA/tools/content",
  });
});

it("an agency starter's notification links to the portal Content page", async () => {
  waitingTopic();
  db.user.findUnique.mockResolvedValue({ role: "AGENCY" });
  run.mockResolvedValue({ ok: true, summary: "done", startedAt: new Date() });
  db.blogPost.findFirst.mockResolvedValue({ id: "p1", title: "Draft title" });
  await startBlogRun("c1", { kind: "WRITE_TOPIC", topicId: "t1" }, "u-agency");
  await flush();
  expect(db.notification.create.mock.calls[0][0].data).toMatchObject({ userId: "u-agency", linkUrl: "/portal/tools/content" });
});

it("finishing with no draft marks FAILED with the agent's message and restores PARKED", async () => {
  waitingTopic("PARKED");
  run.mockResolvedValue({ ok: true, summary: "no tools", startedAt: new Date() });
  db.blogPost.findFirst.mockResolvedValue(null);
  await startBlogRun("c1", { kind: "WRITE_TOPIC", topicId: "t1" }, "u1");
  await flush();
  expect(db.blogContentRun.updateMany.mock.calls[0][0].data).toMatchObject({
    status: "FAILED",
    message: "No draft was saved. Try again",
  });
  expect(db.blogTopic.updateMany).toHaveBeenCalledWith({ where: { id: "t1", status: "QUEUED" }, data: { status: "PARKED" } });
  expect(db.notification.create.mock.calls[0][0].data.title).toBe("A blog run didn't finish");
});

it("a run that throws is FAILED and flags are cleared", async () => {
  run.mockRejectedValue(new Error("boom"));
  await startBlogRun("c1", { kind: "WRITE_NEXT" }, "u1");
  await flush();
  expect(db.blogContentRun.updateMany.mock.calls[0][0].data).toMatchObject({ status: "FAILED", message: "No draft was saved. Try again" });
  expect(db.blogAutomationConfig.updateMany.mock.calls.at(-1)[0].data).toEqual(clearedFlags);
});

it("research succeeds when a list was stored", async () => {
  run.mockResolvedValue({ ok: true, summary: "done", startedAt: new Date() });
  db.blogKeywordResearch.findFirst.mockResolvedValueOnce(null).mockResolvedValue({ id: "r1" }); // none waiting, then the stored list
  await startBlogRun("c1", { kind: "RESEARCH" }, "u1");
  await flush();
  expect(db.blogContentRun.updateMany.mock.calls[0][0].data).toMatchObject({ status: "DONE", researchId: "r1" });
  expect(db.notification.create.mock.calls[0][0].data.title).toBe("New blog ideas are ready");
});

it("a failure setting the flags can't leave a run stuck", async () => {
  db.blogAutomationConfig.updateMany.mockRejectedValueOnce(new Error("db down"));
  expect(await startBlogRun("c1", { kind: "WRITE_NEXT" }, "u1")).toMatchObject({ ok: false, code: "FAILED" });
  expect(db.blogContentRun.updateMany.mock.calls[0][0].data).toMatchObject({ status: "FAILED" });
  expect(run).not.toHaveBeenCalled();
});

it("a run already expired as stale leaves the flags alone, so it can't touch a newer run", async () => {
  run.mockResolvedValue({ ok: true, summary: "x", startedAt: new Date() });
  db.blogPost.findFirst.mockResolvedValue({ id: "p1", title: "T" });
  db.blogContentRun.updateMany.mockResolvedValue({ count: 0 });
  await startBlogRun("c1", { kind: "WRITE_NEXT" }, "u1");
  db.blogAutomationConfig.updateMany.mockClear();
  await flush();
  expect(db.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
  expect(db.notification.create).not.toHaveBeenCalled();
});

describe("plainRunFailure", () => {
  it.each([
    ["WRITE_NEXT", "BLOCKED: The idea you chose is no longer waiting to be written, so nothing was written.", "The idea you chose is no longer waiting to be written"],
    ["WRITE_NEXT", "fetch failed", "The writing service isn't responding. Try again in a few minutes"],
    ["WRITE_LOCAL", "No local area has reviews, photos or search data", "No area has local facts yet. Pick one in New post"],
    ["WRITE_NEXT", "No services for this client yet", "Add this client's services first"],
    ["WRITE_NEXT", "I couldn't find the blog_submit tool, so NOT_DUE", "No draft was saved. Try again"],
    ["RESEARCH", "anything else from the agent", "No ideas were saved. Try again"],
  ] as const)("%s %s", (kind, raw, plain) => {
    expect(plainRunFailure(kind, raw)).toBe(plain);
  });
});

it("blogRunRefusal says why a run can't start, without starting one", async () => {
  expect(await blogRunRefusal("c1")).toBeNull();
  db.blogContentRun.count.mockResolvedValue(3);
  expect(await blogRunRefusal("c1")).toMatchObject({ ok: false, code: "LIMIT" });
  expect(db.blogContentRun.create).not.toHaveBeenCalled();
});

it("expire fails old RUNNING rows, restores the topic, leaves the flags, and leaves fresh rows alone", async () => {
  const now = new Date("2026-11-05T12:00:00Z");
  db.blogContentRun.findMany.mockResolvedValue([{ id: "old", clientAccountId: "c1", topicId: "t1", previousTopicStatus: "PARKED" }]);
  await expireStaleContentRuns(now);
  expect(db.blogContentRun.findMany.mock.calls[0][0].where).toEqual({
    status: "RUNNING",
    startedAt: { lt: new Date(now.getTime() - CONTENT_RUN_STALE_MS) },
  });
  expect(CONTENT_RUN_STALE_MS).toBe(20 * 60 * 1000);
  expect(db.blogContentRun.updateMany.mock.calls[0][0]).toMatchObject({
    where: { id: "old", status: "RUNNING" },
    data: { status: "FAILED", message: "This took too long. Try again" },
  });
  expect(db.blogTopic.updateMany).toHaveBeenCalledWith({ where: { id: "t1", status: "QUEUED" }, data: { status: "PARKED" } });
  // The old agent may still be working: it must stay a manual, draft-only run.
  expect(db.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
});

it("retry dismisses the old row and starts the same kind, topic and seed", async () => {
  db.blogContentRun.findUnique.mockResolvedValue({ id: "old", clientAccountId: "c1", kind: "WRITE_LOCAL", topicId: null, seed: "Hyde Park", status: "FAILED" });
  expect(await retryContentRun("old", "u2")).toEqual({ ok: true, runId: "run1" });
  expect(db.blogContentRun.create.mock.calls[0][0].data).toMatchObject({ kind: "WRITE_LOCAL", seed: "Hyde Park", startedById: "u2" });
  expect(db.blogContentRun.update).toHaveBeenCalledWith({ where: { id: "old" }, data: { dismissedAt: expect.any(Date) } });
});

it("a retry that can't start keeps the failed row", async () => {
  db.blogContentRun.findUnique.mockResolvedValue({ id: "old", clientAccountId: "c1", kind: "WRITE_NEXT", topicId: null, seed: null, status: "FAILED" });
  db.blogContentRun.count.mockResolvedValue(3);
  expect(await retryContentRun("old", "u2")).toMatchObject({ ok: false, code: "LIMIT" });
  expect(db.blogContentRun.update).not.toHaveBeenCalled();
});
