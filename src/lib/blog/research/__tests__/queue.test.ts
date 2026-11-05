jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { blogTopic: { aggregate: jest.fn(), create: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { pickKeyword, createTopicsFromRows, UNSCORED_NOTE } from "@/lib/blog/research/queue";
import type { ResearchRow } from "@/lib/blog/research/score";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const row = (keyword: string, score: number, tier: ResearchRow["tier"], extra: Partial<ResearchRow> = {}): ResearchRow => ({
  keyword,
  workingTitle: `${keyword} title`,
  score,
  signals: { forum: 1, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 },
  tier,
  angle: tier === "SKIP" ? null : "how-to",
  currentRank: null,
  paa: [],
  aiOverview: null,
  serpTop: [{ domain: "reddit.com", title: "x" }],
  ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  db.blogTopic.aggregate.mockResolvedValue({ _min: { position: 3 }, _max: { position: 9 } });
  db.blogTopic.create.mockImplementation(({ data }: { data: { keyword: string } }) => Promise.resolve({ id: `t-${data.keyword}` }));
});

it("picks the best Tier 1, else the best Tier 2, else the agent's first candidate", () => {
  expect(pickKeyword([row("a", 40, "TIER_2"), row("b", 65, "TIER_1"), row("c", 90, "TIER_1")])?.keyword).toBe("c");
  expect(pickKeyword([row("a", 20, "SKIP"), row("b", 45, "TIER_2"), row("c", 50, "TIER_2")])?.keyword).toBe("c");
  expect(pickKeyword([row("a", 0, "SKIP", { skipped: "x" }), row("b", 0, "SKIP", { skipped: "x" })])?.keyword).toBe("a");
  expect(pickKeyword([])).toBeNull();
});

it("unscored rows are only kept when asked for, and are never queued for writing", async () => {
  const rows = [row("t1", 70, "TIER_1"), row("none", 0, "SKIP", { skipped: "no SERP results" }), row("s", 10, "SKIP")];
  await createTopicsFromRows({ clientAccountId: "cla", researchId: "r1", rows, createdById: "u1" });
  expect(db.blogTopic.create.mock.calls.map((c) => c[0].data.keyword)).toEqual(["t1"]);
  jest.clearAllMocks();
  await createTopicsFromRows({ clientAccountId: "cla", researchId: "r1", rows, createdById: "u1", includeUnscored: true });
  const created = db.blogTopic.create.mock.calls.map((c) => c[0].data);
  expect(created.map((d) => d.keyword)).toEqual(["t1", "none"]);
  expect(created[1]).toMatchObject({ status: "PARKED", serpScore: null });
});

it("puts the picked keyword at the top of the queue, then Tier 1, then Tier 2 parked; drops Skip", async () => {
  const rows = [row("t1", 70, "TIER_1"), row("t2", 40, "TIER_2"), row("s", 10, "SKIP"), row("best", 90, "TIER_1")];
  await createTopicsFromRows({ clientAccountId: "cla", researchId: "r1", rows, createdById: "u1", first: rows[3] });
  const data = db.blogTopic.create.mock.calls.map((c) => c[0].data);
  expect(data.map((d) => [d.keyword, d.status, d.position])).toEqual([
    ["best", "QUEUED", 2],
    ["t1", "QUEUED", 10],
    ["t2", "PARKED", 11],
  ]);
});

it("an unscored pick is queued with a note saying so", async () => {
  const first = row("x", 0, "SKIP", { skipped: "DataForSEO not configured" });
  await createTopicsFromRows({ clientAccountId: "cla", researchId: "r1", rows: [first], createdById: "u1", first });
  expect(db.blogTopic.create.mock.calls[0][0].data).toMatchObject({
    status: "QUEUED",
    serpScore: null,
    notes: `${UNSCORED_NOTE} (DataForSEO not configured)`,
  });
});
