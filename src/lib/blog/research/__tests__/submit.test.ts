jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    blogKeywordResearch: { findFirst: jest.fn(), create: jest.fn() },
    blogAutomationConfig: { updateMany: jest.fn() },
  },
}));
jest.mock("@/lib/blog/context", () => ({ buildBlogContext: jest.fn() }));
jest.mock("@/lib/blog/research/serp", () => ({ fetchOrganicTop10: jest.fn() }));
jest.mock("@/lib/serp/providers/mcp-scraper", () => ({ mcpScraperExtras: jest.fn() }));
jest.mock("@/lib/blog/topics", () => ({ fetchQueryPositions: jest.fn() }));
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: () => true }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));

import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { fetchOrganicTop10 } from "@/lib/blog/research/serp";
import { mcpScraperExtras } from "@/lib/serp/providers/mcp-scraper";
import { fetchQueryPositions } from "@/lib/blog/topics";
import { notifyDiscord } from "@/lib/notifications/discord";
import { submitKeywordResearch } from "@/lib/blog/research/submit";
import { BlogSubmitError } from "@/lib/blog/validate";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const ctx = {
  blocked: null,
  mode: "RESEARCH",
  manual: true,
  clientName: "Acme Air",
  research: { seedTopic: null, location: "Tampa,Florida,United States", gscQueries: [], publishedKeywords: [], rejectNote: null },
};
const cands = Array.from({ length: 10 }, (_, i) => ({ keyword: `ac repair topic ${i} tampa`, workingTitle: `AC Repair Topic ${i} in Tampa` }));

beforeEach(() => {
  jest.clearAllMocks();
  (buildBlogContext as jest.Mock).mockResolvedValue(ctx);
  db.clientAccount.findUnique.mockResolvedValue({ magnetClientId: 7 });
  db.blogKeywordResearch.findFirst.mockResolvedValue(null);
  db.blogKeywordResearch.create.mockResolvedValue({ id: "r1" });
  (fetchOrganicTop10 as jest.Mock).mockResolvedValue({
    location: "Tampa,Florida,United States",
    rows: [
      { position: 1, domain: "reddit.com", title: "x", url: "https://reddit.com/a" },
      { position: 2, domain: "quora.com", title: "y", url: "https://quora.com/b" },
      { position: 3, domain: "yelp.com", title: "z", url: "https://yelp.com/c" },
    ],
  });
  (mcpScraperExtras as jest.Mock).mockResolvedValue({ paa: ["Q?"], aiOverview: { detected: true, citations: [] } });
  (fetchQueryPositions as jest.Mock).mockResolvedValue(new Map([["ac repair topic 0 tampa", 12.3]]));
});

it("scores every candidate, stores the run, clears the manual flag, posts to Discord", async () => {
  const out = await submitKeywordResearch({ clientAccountId: "cla", candidates: cands });
  const data = db.blogKeywordResearch.create.mock.calls[0][0].data;
  expect(data.rows).toHaveLength(10);
  expect(data.rows[0]).toMatchObject({ keyword: "ac repair topic 0 tampa", score: 85, tier: "TIER_1", currentRank: 12.3, paa: ["Q?"] });
  expect(data.location).toBe("Tampa,Florida,United States");
  expect(db.blogAutomationConfig.updateMany).toHaveBeenCalledWith({
    where: { clientAccountId: "cla" },
    data: { manualRequestedAt: null, manualMode: null, manualSeedTopic: null },
  });
  expect(notifyDiscord).toHaveBeenCalledWith("blog-syndication", expect.anything());
  expect(out.headline).toMatch(/^RESEARCH: 10 Tier 1 keywords awaiting approval/);
  expect(out.table).toMatch(/^KEYWORD/);
});

it("rejects fewer than 10 or more than 15 distinct candidates", async () => {
  await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: cands.slice(0, 9) })).rejects.toThrow(/10-15/);
  const dup = [...cands.slice(0, 9), { ...cands[0], keyword: cands[0].keyword.toUpperCase() }];
  await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: dup })).rejects.toThrow(/10-15/);
});

it("refuses in WRITE mode and while a list is pending", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValueOnce({ ...ctx, mode: "WRITE" });
  await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: cands })).rejects.toThrow(BlogSubmitError);
  db.blogKeywordResearch.findFirst.mockResolvedValueOnce({ id: "old" });
  await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: cands })).rejects.toThrow(/already waiting/);
});

it("marks a keyword skipped when the SERP call returns nothing", async () => {
  (fetchOrganicTop10 as jest.Mock).mockResolvedValueOnce({ location: "Tampa,Florida,United States", rows: [] });
  await submitKeywordResearch({ clientAccountId: "cla", candidates: cands });
  const first = db.blogKeywordResearch.create.mock.calls[0][0].data.rows[0];
  expect(first).toMatchObject({ tier: "SKIP", skipped: "no SERP results", angle: null });
});

it("marks a keyword skipped when its SERP call errors, instead of failing the run", async () => {
  (fetchOrganicTop10 as jest.Mock).mockRejectedValueOnce(new Error("DataForSEO HTTP 500"));
  await submitKeywordResearch({ clientAccountId: "cla", candidates: cands });
  const first = db.blogKeywordResearch.create.mock.calls[0][0].data.rows[0];
  expect(first).toMatchObject({ tier: "SKIP", skipped: "SERP error: DataForSEO HTTP 500" });
});
