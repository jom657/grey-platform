jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    blogKeywordResearch: { findFirst: jest.fn(), create: jest.fn() },
    blogAutomationConfig: { updateMany: jest.fn() },
    automation: { findUnique: jest.fn() },
    user: { findFirst: jest.fn() },
  },
}));
jest.mock("@/lib/blog/research/queue", () => ({
  ...jest.requireActual("@/lib/blog/research/queue"),
  createTopicsFromRows: jest.fn(),
}));
jest.mock("@/lib/blog/context", () => ({ buildBlogContext: jest.fn() }));
jest.mock("@/lib/blog/research/serp", () => ({ fetchOrganicTop10: jest.fn() }));
jest.mock("@/lib/serp/providers/mcp-scraper", () => ({ mcpScraperExtras: jest.fn() }));
jest.mock("@/lib/blog/topics", () => ({ fetchQueryPositions: jest.fn() }));
jest.mock("@/lib/seo-autopilot/gsc-store", () => ({ loadGscScope: jest.fn() }));
const dfsConfigured = jest.fn(() => true);
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: () => dfsConfigured() }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));

import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { fetchOrganicTop10 } from "@/lib/blog/research/serp";
import { mcpScraperExtras } from "@/lib/serp/providers/mcp-scraper";
import { fetchQueryPositions } from "@/lib/blog/topics";
import { loadGscScope } from "@/lib/seo-autopilot/gsc-store";
import { notifyDiscord } from "@/lib/notifications/discord";
import { submitKeywordResearch } from "@/lib/blog/research/submit";
import { createTopicsFromRows } from "@/lib/blog/research/queue";
import { BlogSubmitError } from "@/lib/blog/validate";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const ctx = {
  blocked: null,
  mode: "RESEARCH",
  manual: true,
  clientName: "Acme Air",
  services: ["AC Repair", "Duct Cleaning"],
  research: { autoPick: false, seedTopic: null, location: "Tampa,Florida,United States", gscQueries: [], publishedKeywords: [], rejectNote: null },
};
const cands = Array.from({ length: 10 }, (_, i) => ({
  keyword: `ac repair topic ${i} tampa`,
  workingTitle: `AC Repair Topic ${i} in Tampa`,
  service: "AC Repair",
}));
// A weak top 10: two forums + yelp on top, then small sites, every title off-topic
// → (30·2 + 30·2 + 25·2 + 7·15) / 390 = 71, Tier 1.
const weakSerp = [
  { position: 1, domain: "reddit.com", title: "x", url: "https://reddit.com/a" },
  { position: 2, domain: "quora.com", title: "y", url: "https://quora.com/b" },
  { position: 3, domain: "yelp.com", title: "z", url: "https://yelp.com/c" },
  ...Array.from({ length: 7 }, (_, i) => ({ position: i + 4, domain: `small${i}.com`, title: "w", url: `https://small${i}.com/` })),
];

beforeEach(() => {
  jest.clearAllMocks();
  dfsConfigured.mockReturnValue(true);
  db.automation.findUnique.mockResolvedValue({ createdById: "owner1" });
  (buildBlogContext as jest.Mock).mockResolvedValue(ctx);
  (loadGscScope as jest.Mock).mockResolvedValue({ agencyKey: 3, clientKey: 7, sourceIds: [3] });
  db.blogKeywordResearch.findFirst.mockResolvedValue(null);
  db.blogKeywordResearch.create.mockResolvedValue({ id: "r1" });
  (fetchOrganicTop10 as jest.Mock).mockResolvedValue({ location: "Tampa,Florida,United States", rows: weakSerp });
  (mcpScraperExtras as jest.Mock).mockResolvedValue({ paa: ["Q?"], aiOverview: { detected: true, citations: [] } });
  (fetchQueryPositions as jest.Mock).mockResolvedValue(new Map([["ac repair topic 0 tampa", 12.3]]));
});

it("scores every candidate, stores the run, clears the manual flag, posts to Discord", async () => {
  const out = await submitKeywordResearch({ clientAccountId: "cla", candidates: cands });
  const data = db.blogKeywordResearch.create.mock.calls[0][0].data;
  expect(data.rows).toHaveLength(10);
  expect(data.rows[0]).toMatchObject({ keyword: "ac repair topic 0 tampa", score: 71, tier: "TIER_1", service: "AC Repair", currentRank: 12.3, paa: ["Q?"] });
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

it("refuses a candidate whose service isn't one of the client's services", async () => {
  const bad = cands.map((c, i) => (i === 2 ? { ...c, service: "Omni Channel SEO" } : i === 4 ? { ...c, service: "" } : c));
  const p = submitKeywordResearch({ clientAccountId: "cla", candidates: bad });
  await expect(p).rejects.toThrow(/"ac repair topic 2 tampa"[^;]*Omni Channel SEO[^;]*AC Repair, Duct Cleaning/);
  await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: bad })).rejects.toThrow(/"ac repair topic 4 tampa"/);
  expect(db.blogKeywordResearch.create).not.toHaveBeenCalled();
});

it("matches the service case-insensitively and stores the client's spelling", async () => {
  await submitKeywordResearch({ clientAccountId: "cla", candidates: cands.map((c) => ({ ...c, service: "ac repair" })) });
  expect(db.blogKeywordResearch.create.mock.calls[0][0].data.rows[0].service).toBe("AC Repair");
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

describe("blog run (autoPick)", () => {
  const autoCtx = { ...ctx, research: { ...ctx.research, autoPick: true } };

  it("stores the list approved, queues the top keyword first, keeps the manual flag for the write", async () => {
    (buildBlogContext as jest.Mock).mockResolvedValue(autoCtx);
    (fetchOrganicTop10 as jest.Mock).mockImplementation(async (kw: string) => ({
      location: "Tampa,Florida,United States",
      rows: kw.includes("topic 3") ? weakSerp : [{ position: 1, domain: "homedepot.com", title: kw, url: "https://homedepot.com/a" }],
    }));
    const out = await submitKeywordResearch({ clientAccountId: "cla", candidates: cands });
    expect(out.picked).toMatchObject({ keyword: "ac repair topic 3 tampa", tier: "TIER_1" });
    expect(out.headline).toMatch(/^PICKED "ac repair topic 3 tampa".*WRITE/);
    expect(db.blogKeywordResearch.create.mock.calls[0][0].data).toMatchObject({
      status: "APPROVED",
      steps: { auto: true, picked: "ac repair topic 3 tampa" },
    });
    expect((createTopicsFromRows as jest.Mock).mock.calls[0][0]).toMatchObject({
      clientAccountId: "cla",
      researchId: "r1",
      createdById: "owner1",
      first: expect.objectContaining({ keyword: "ac repair topic 3 tampa" }),
    });
    expect(db.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
  });

  it("ignores a list awaiting approval", async () => {
    (buildBlogContext as jest.Mock).mockResolvedValue(autoCtx);
    db.blogKeywordResearch.findFirst.mockResolvedValue({ id: "old" });
    await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: cands })).resolves.toBeTruthy();
  });

  it("without DataForSEO, picks the agent's first candidate (unscored) instead of stopping", async () => {
    (buildBlogContext as jest.Mock).mockResolvedValue(autoCtx);
    dfsConfigured.mockReturnValue(false);
    const out = await submitKeywordResearch({ clientAccountId: "cla", candidates: cands });
    expect(fetchOrganicTop10).not.toHaveBeenCalled();
    expect(out.picked?.keyword).toBe("ac repair topic 0 tampa");
    expect(out.headline).toMatch(/unscored/);
  });

  it("standalone research still needs DataForSEO", async () => {
    dfsConfigured.mockReturnValue(false);
    await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: cands })).rejects.toThrow(/DataForSEO/);
  });
});
