jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogKeywordResearch: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    blogTopic: { aggregate: jest.fn(), create: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/blog/board", () => ({ createBoardTask: jest.fn() }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));

import prisma from "@/lib/prisma";
import { createBoardTask } from "@/lib/blog/board";
import { approveResearch } from "@/lib/blog/research/approve";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const mk = (keyword: string, score: number, tier: string) => ({
  keyword,
  workingTitle: `${keyword} title`,
  score,
  tier,
  angle: "how-to",
  signals: { forum: 1, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 },
  currentRank: null,
  paa: ["Q?"],
  aiOverview: null,
  serpTop: [{ domain: "reddit.com", title: "x" }],
});

beforeEach(() => {
  jest.clearAllMocks();
  db.blogKeywordResearch.findUnique.mockResolvedValue({
    id: "r1",
    clientAccountId: "cla",
    status: "PENDING_APPROVAL",
    rows: [mk("k1", 80, "TIER_1"), mk("k2", 40, "TIER_2"), mk("k3", 10, "SKIP"), mk("k4", 70, "TIER_1")],
    summary: { tier1: 2, tier2: 1, skip: 1, top3: ["k1", "k4"], patterns: [] },
  });
  db.blogKeywordResearch.updateMany.mockResolvedValue({ count: 1 });
  db.blogTopic.aggregate.mockResolvedValue({ _max: { position: 4 } });
  db.blogTopic.create.mockResolvedValue({ id: "t" });
  db.clientAccount.findUnique.mockResolvedValue({ businessName: "Acme", project: { id: "p1" } });
  (createBoardTask as jest.Mock).mockResolvedValue("task1");
});

it("queues Tier 1, parks Tier 2, skips Skip rows, records a Done task", async () => {
  const out = await approveResearch("r1", ["k1", "k2", "k3", "k4"], "u1");
  expect(db.blogKeywordResearch.updateMany).toHaveBeenCalledWith({
    where: { id: "r1", status: "PENDING_APPROVAL" },
    data: expect.objectContaining({ status: "APPROVED", decidedById: "u1" }),
  });
  const created = db.blogTopic.create.mock.calls.map((c) => c[0].data);
  expect(created.map((d) => [d.keyword, d.status, d.position])).toEqual([
    ["k1", "QUEUED", 5],
    ["k4", "QUEUED", 6],
    ["k2", "PARKED", 7],
  ]);
  expect(created[0]).toMatchObject({
    clientAccountId: "cla",
    source: "RESEARCH",
    topic: "k1 title",
    angle: "how-to",
    serpScore: 80,
    researchId: "r1",
    paa: ["Q?"],
    notes: "reddit.com (forum:1)",
  });
  expect(createBoardTask).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p1", column: "done" }));
  expect(out).toEqual({ queued: 2, parked: 1, steps: { task: "Task created" } });
});

it("saves a picked keyword that couldn't be scored, parked; a real Skip stays out", async () => {
  db.blogKeywordResearch.findUnique.mockResolvedValueOnce({
    id: "r1",
    clientAccountId: "cla",
    status: "PENDING_APPROVAL",
    rows: [{ ...mk("Unscored KW", 0, "SKIP"), skipped: "no SERP results" }, mk("k3", 10, "SKIP")],
    summary: { tier1: 0, tier2: 0, skip: 2, top3: [], patterns: [] },
  });
  const out = await approveResearch("r1", ["Unscored KW", "k3"], "u1");
  const created = db.blogTopic.create.mock.calls.map((c) => c[0].data);
  expect(created.map((d) => [d.keyword, d.status, d.serpScore])).toEqual([["Unscored KW", "PARKED", null]]);
  expect(out).toMatchObject({ queued: 0, parked: 1 });
});

it("only creates the picked keywords", async () => {
  await approveResearch("r1", ["k4"], "u1");
  expect(db.blogTopic.create).toHaveBeenCalledTimes(1);
  expect(db.blogTopic.create.mock.calls[0][0].data.keyword).toBe("k4");
});

it("reports a task failure without undoing the approval", async () => {
  (createBoardTask as jest.Mock).mockRejectedValueOnce(new Error("The SEO board has no columns"));
  const out = await approveResearch("r1", ["k1"], "u1");
  expect(db.blogTopic.create).toHaveBeenCalledTimes(1);
  expect(out.steps.task).toBe("Failed: The SEO board has no columns");
});

it("refuses a run that is no longer pending", async () => {
  db.blogKeywordResearch.updateMany.mockResolvedValue({ count: 0 });
  await expect(approveResearch("r1", ["k1"], "u1")).rejects.toThrow(/already/);
});
