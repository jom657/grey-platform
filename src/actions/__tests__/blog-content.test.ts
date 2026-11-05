jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogTopic: { findMany: jest.fn(), findUnique: jest.fn(), aggregate: jest.fn(), create: jest.fn(), deleteMany: jest.fn() },
    blogContentRun: { findMany: jest.fn(), updateMany: jest.fn() },
    blogKeywordResearch: { findMany: jest.fn(), findUnique: jest.fn() },
    blogPost: { findMany: jest.fn() },
    clientAccount: { findMany: jest.fn(), findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/blog/content-runs", () => ({
  startBlogRun: jest.fn(),
  retryContentRun: jest.fn(),
  expireStaleContentRuns: jest.fn(),
  busyBlogClientIds: jest.fn(),
  blogRunRefusal: jest.fn(),
  readinessOf: () => ({ missing: [], cancelled: false }),
}));
jest.mock("@/lib/blog/tracker-load", () => ({ loadTrackerRows: jest.fn() }));

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { blogRunRefusal, busyBlogClientIds, expireStaleContentRuns, retryContentRun, startBlogRun } from "@/lib/blog/content-runs";
import { loadTrackerRows } from "@/lib/blog/tracker-load";
import { dismissRun, findNewIdeas, getChooser, getClientReadiness, getContentData, retryRun, startNewPost, writeTopicNow } from "@/actions/blog-content";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const start = startBlogRun as jest.Mock;
const ok = { ok: true, runId: "run1" };

beforeEach(() => {
  jest.resetAllMocks();
  (requireAdminOrManager as jest.Mock).mockResolvedValue({ userId: "u1" });
  start.mockResolvedValue(ok);
  db.blogTopic.findMany.mockResolvedValue([]);
  db.blogTopic.aggregate.mockResolvedValue({ _min: { position: 4 } });
  db.blogTopic.create.mockResolvedValue({ id: "new" });
  db.blogContentRun.findMany.mockResolvedValue([]);
  db.blogKeywordResearch.findMany.mockResolvedValue([]);
  db.blogPost.findMany.mockResolvedValue([]);
  db.clientAccount.findMany.mockResolvedValue([]);
  (loadTrackerRows as jest.Mock).mockResolvedValue([]);
  (busyBlogClientIds as jest.Mock).mockResolvedValue([]);
});

it("writes the clicked topic for its own client", async () => {
  db.blogTopic.findUnique.mockResolvedValue({ clientAccountId: "c1" });
  expect(await writeTopicNow("t1")).toEqual(ok);
  expect(start).toHaveBeenCalledWith("c1", { kind: "WRITE_TOPIC", topicId: "t1" }, "u1");
});

it("a topic that's gone doesn't start anything", async () => {
  db.blogTopic.findUnique.mockResolvedValue(null);
  expect(await writeTopicNow("t1")).toMatchObject({ ok: false, code: "GONE" });
  expect(start).not.toHaveBeenCalled();
});

describe("New post", () => {
  it("a typed topic matching an unwritten one reuses it", async () => {
    db.blogTopic.findMany.mockResolvedValue([{ id: "t9", topic: "Other", keyword: "ac repair tampa" }]);
    await startNewPost("c1", { topic: "  AC  Repair Tampa " });
    expect(db.blogTopic.create).not.toHaveBeenCalled();
    expect(db.blogTopic.findMany.mock.calls[0][0].where).toEqual({ clientAccountId: "c1", status: { in: ["QUEUED", "PARKED"] } });
    expect(start).toHaveBeenCalledWith("c1", { kind: "WRITE_TOPIC", topicId: "t9" }, "u1");
  });

  it("punctuation around a typed topic doesn't make a duplicate of an unwritten idea", async () => {
    db.blogTopic.findMany.mockResolvedValue([{ id: "t9", topic: "How Much Per Month?", keyword: "how much does a mini split cost to run" }]);
    await startNewPost("c1", { topic: "how much does a mini split cost to run," });
    expect(db.blogTopic.create).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledWith("c1", { kind: "WRITE_TOPIC", topicId: "t9" }, "u1");
  });

  it("a new typed topic is created at the top and pinned", async () => {
    await startNewPost("c1", { topic: "Duct cleaning", keyword: " duct cleaning tampa " });
    expect(db.blogTopic.create.mock.calls[0][0].data).toMatchObject({
      clientAccountId: "c1",
      topic: "Duct cleaning",
      keyword: "duct cleaning tampa",
      position: 3,
      createdById: "u1",
    });
    expect(start).toHaveBeenCalledWith("c1", { kind: "WRITE_TOPIC", topicId: "new" }, "u1");
  });

  it("a refused start doesn't queue the typed topic", async () => {
    const refusal = { ok: false, code: "BUSY", message: "busy" };
    (blogRunRefusal as jest.Mock).mockResolvedValue(refusal);
    expect(await startNewPost("c1", { topic: "Duct cleaning" })).toEqual(refusal);
    expect(db.blogTopic.create).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it("a start that loses a race removes the topic it just made", async () => {
    start.mockResolvedValue({ ok: false, code: "BUSY", message: "busy" });
    await startNewPost("c1", { topic: "Duct cleaning" });
    expect(db.blogTopic.deleteMany).toHaveBeenCalledWith({ where: { id: "new", status: "QUEUED" } });
  });

  it("an empty topic is WRITE_NEXT", async () => {
    await startNewPost("c1", { topic: "   " });
    expect(start).toHaveBeenCalledWith("c1", { kind: "WRITE_NEXT" }, "u1");
  });

  it("local goes to WRITE_LOCAL with the area", async () => {
    await startNewPost("c1", { topic: "ignored", local: { area: "Hyde Park" } });
    expect(start).toHaveBeenCalledWith("c1", { kind: "WRITE_LOCAL", area: "Hyde Park" }, "u1");
    expect(db.blogTopic.create).not.toHaveBeenCalled();
  });
});

it("Find new ideas passes the focus", async () => {
  await findNewIdeas("c1", "ducts");
  expect(start).toHaveBeenCalledWith("c1", { kind: "RESEARCH", focus: "ducts" }, "u1");
});

it("Try again passes the current user", async () => {
  (retryContentRun as jest.Mock).mockResolvedValue(ok);
  await retryRun("run1");
  expect(retryContentRun).toHaveBeenCalledWith("run1", "u1");
});

it("dismiss only touches a failed run", async () => {
  db.blogContentRun.updateMany.mockResolvedValue({ count: 1 });
  expect(await dismissRun("run1")).toEqual({ ok: true });
  expect(db.blogContentRun.updateMany.mock.calls[0][0]).toEqual({
    where: { id: "run1", status: "FAILED" },
    data: { dismissedAt: expect.any(Date) },
  });
});

it.each([
  ["writeTopicNow", () => writeTopicNow("t1")],
  ["startNewPost", () => startNewPost("c1", {})],
  ["findNewIdeas", () => findNewIdeas("c1")],
  ["retryRun", () => retryRun("r")],
  ["dismissRun", () => dismissRun("r")],
  ["getContentData", () => getContentData()],
  ["getChooser", () => getChooser("r")],
  ["getClientReadiness", () => getClientReadiness("c1")],
])("%s refuses a client user", async (_name, call) => {
  (requireAdminOrManager as jest.Mock).mockRejectedValue(new Error("redirect"));
  await expect(call()).rejects.toThrow("redirect");
  expect(start).not.toHaveBeenCalled();
});

describe("getClientReadiness", () => {
  it.each([
    ["ADMIN", true],
    ["MANAGER", true],
    ["MEMBER", false],
  ])("%s: can open the Clients page = %s", async (role, can) => {
    (requireAdminOrManager as jest.Mock).mockResolvedValue({ userId: "u1", role });
    db.clientAccount.findUnique.mockResolvedValue({ aiContext: null, website: null, brain: null, status: "ACTIVE" });
    expect(await getClientReadiness("c1")).toMatchObject({ canOpenClients: can });
  });
});

describe("getContentData", () => {
  it("expires stale runs, shows busy clients, and hides dismissed and finished runs", async () => {
    (busyBlogClientIds as jest.Mock).mockResolvedValue(["c7"]);
    db.blogContentRun.findMany.mockResolvedValue([
      { id: "r1", clientAccountId: "c1", kind: "WRITE_NEXT", topicId: null, label: "New post", status: "RUNNING", message: null, clientAccount: { businessName: "Acme" } },
    ]);
    const d = await getContentData();
    expect(expireStaleContentRuns).toHaveBeenCalled();
    expect(d.busyClientIds).toEqual(["c7"]);
    expect(db.blogContentRun.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ status: "RUNNING" }, { status: "FAILED", dismissedAt: null }],
    });
    expect(d.runs[0]).toEqual({ id: "r1", clientAccountId: "c1", clientName: "Acme", kind: "WRITE_NEXT", topicId: null, label: "New post", status: "RUNNING", message: null });
  });

  it("counts a waiting list's ideas, including unscored ones, and lists rejected posts with notes", async () => {
    db.blogKeywordResearch.findMany.mockResolvedValue([
      { id: "k1", clientAccountId: "c1", rows: [{ tier: "TIER_1" }, { tier: "SKIP" }, { tier: "SKIP", skipped: "x" }], clientAccount: { businessName: "Acme" } },
    ]);
    const createdAt = new Date();
    db.blogPost.findMany.mockResolvedValue([{ id: "p1", clientAccountId: "c1", title: "Old", note: "No", createdAt, clientAccount: { businessName: "Acme" } }]);
    const d = await getContentData("c1");
    expect(d.keywordLists).toEqual([{ id: "k1", clientAccountId: "c1", clientName: "Acme", ideas: 2 }]);
    expect(d.rejected).toEqual([{ id: "p1", clientAccountId: "c1", clientName: "Acme", title: "Old", note: "No", createdAt }]);
    expect(db.blogPost.findMany.mock.calls[0][0].where).toEqual({ status: "REJECTED", clientAccountId: "c1" });
  });

  it("gives readiness for every client with an idea", async () => {
    (loadTrackerRows as jest.Mock).mockResolvedValue([{ clientAccountId: "c1" }, { clientAccountId: "c1" }, { clientAccountId: "c2" }]);
    db.clientAccount.findMany.mockResolvedValue([{ id: "c1" }, { id: "c2" }]);
    const d = await getContentData();
    expect(db.clientAccount.findMany.mock.calls[0][0].where).toEqual({ id: { in: ["c1", "c2"] } });
    expect(Object.keys(d.readiness)).toEqual(["c1", "c2"]);
  });
});

it("the chooser only opens a list that's still waiting", async () => {
  db.blogKeywordResearch.findUnique.mockResolvedValue({ id: "k1", status: "APPROVED", rows: [], clientAccount: { businessName: "Acme" } });
  expect(await getChooser("k1")).toBeNull();
  db.blogKeywordResearch.findUnique.mockResolvedValue({
    id: "k1",
    status: "PENDING_APPROVAL",
    rows: [{ keyword: "a", workingTitle: "A", tier: "TIER_1", score: 70 }],
    clientAccount: { businessName: "Acme" },
  });
  expect(await getChooser("k1")).toMatchObject({ id: "k1", clientName: "Acme", rows: [{ keyword: "a", label: "Good chance" }] });
});
