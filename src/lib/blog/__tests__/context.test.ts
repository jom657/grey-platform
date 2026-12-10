jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    blogTopic: { findFirst: jest.fn() },
    blogKeywordResearch: { findFirst: jest.fn() },
    blogPost: { findMany: jest.fn(), findFirst: jest.fn() },
    photoAutomationConfig: { findUnique: jest.fn() },
    gbpReviewRecord: {
      findMany: jest.fn(async () => [
        { reviewId: "r1", reviewer: "Josephine Miller", comment: "They flushed our water heater and the smell was gone the same day. Friendly and honest.", reviewCreateTime: new Date("2026-09-01") },
        { reviewId: "r2", reviewer: "Sam", comment: "Great!", reviewCreateTime: null },
      ]),
    },
  },
}));
jest.mock("@/lib/blog/config", () => ({
  ...jest.requireActual("@/lib/blog/config"),
  getOrCreateBlogConfig: jest.fn(),
}));
jest.mock("@/lib/agents/security/crypto", () => ({ decryptKey: (s: string) => s, encryptKey: (s: string) => s }));
jest.mock("@/lib/wordpress/client", () => ({
  wpListPosts: jest.fn(),
  wpPublicList: jest.fn(),
  wpRecentPostCards: jest.fn(async () => [{ title: "Hello", url: "https://acme.com/hello/", image: "https://acme.com/h.jpg" }]),
}));
jest.mock("@/lib/blog/topics", () => ({ fetchStrikingQueries: jest.fn() }));
jest.mock("@/lib/seo-autopilot/gsc-store", () => ({ loadGscScope: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({ listImagesRecursive: jest.fn() }));
jest.mock("@/lib/photos/context", () => ({ resolvePhotosFolder: jest.fn(async () => "raw") }));
jest.mock("@/lib/clients/service-list", () => ({
  readServiceList: jest.fn(() => ["AC Repair", "Duct Cleaning"]),
  saveServiceList: jest.fn(async (_id: string, s: string[]) => s),
  servicesFromOnboarding: jest.fn(async () => []),
}));
jest.mock("@/lib/blog/local-context", () => ({ planLocalPost: jest.fn() }));
jest.mock("@/lib/youtube/channel", () => ({
  isYoutubeConfigured: () => true,
  listChannelVideos: jest.fn(async () => [{ youtubeId: "dQw4w9WgXcQ", title: "AC tune-up", publishedAt: "2026-09-01" }]),
}));

import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig } from "@/lib/blog/config";
import { wpListPosts, wpPublicList } from "@/lib/wordpress/client";
import { fetchStrikingQueries } from "@/lib/blog/topics";
import { loadGscScope } from "@/lib/seo-autopilot/gsc-store";
import { listImagesRecursive } from "@/lib/photos/drive";
import { buildBlogContext, siteDomain, BLOG_NO_SERVICES_BLOCK, TOPIC_GONE_BLOCK } from "@/lib/blog/context";
import { readServiceList, saveServiceList, servicesFromOnboarding } from "@/lib/clients/service-list";
import { planLocalPost } from "@/lib/blog/local-context";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const now = new Date("2026-10-05T18:00:00Z");
const cfg = {
  cadence: "MONTHLY",
  autoPublish: false,
  nextDueAt: null,
  channels: ["GBP", "X"],
  wpSiteUrl: "https://acme.com",
  wpUsername: "u",
  wpAppPasswordEnc: "x",
};
const queuedTopic = {
  id: "t1",
  source: "RESEARCH",
  topic: "Why Your AC Breaker Keeps Tripping",
  keyword: "ac breaker keeps tripping",
  notes: "forum:2",
  angle: "problem-solution",
  serpScore: 72,
  currentRank: 14.2,
  paa: ["Why?"],
  aiOverview: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "Acme Air",
    website: "https://www.acme.com/",
    brain: null,
    aiContext: "x",
    project: { id: "p1" },
    serviceArea: "Tampa, FL; Brandon, FL",
    phone: " 813-555-0100 ",
  });
  (wpPublicList as jest.Mock).mockImplementation(async (_site: string, type: string) =>
    type === "pages" ? [{ title: "AC Repair", url: "https://acme.com/ac-repair/" }] : [{ title: "Pub", url: "https://acme.com/pub/" }]
  );
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue(cfg);
  db.blogTopic.findFirst.mockResolvedValue(null);
  db.blogPost.findFirst.mockResolvedValue(null);
  (planLocalPost as jest.Mock).mockResolvedValue(null);
  db.blogKeywordResearch.findFirst.mockResolvedValue(null);
  db.blogPost.findMany.mockResolvedValue([{ title: "Old", wpUrl: "https://acme.com/old/", keyword: "old kw" }]);
  (wpListPosts as jest.Mock).mockResolvedValue([{ title: "Hello", url: "https://acme.com/hello/", slug: "hello", id: 1 }]);
  (loadGscScope as jest.Mock).mockResolvedValue({ agencyKey: 3, clientKey: 7, sourceIds: [3] });
  (fetchStrikingQueries as jest.Mock).mockResolvedValue([{ query: "ac repair tampa", impressions: 120, position: 8.2 }]);
  db.photoAutomationConfig.findUnique.mockResolvedValue({ optimizedFolderId: "opt" });
  (listImagesRecursive as jest.Mock).mockImplementation(async (root: string) =>
    root === "opt"
      ? [{ id: "f1", name: "acme_ac-repair_tampa-fl_01.jpg", createdTime: "2026-01-01", folderPath: "" }]
      : [
          { id: "f1", name: "dup.jpg", createdTime: "2026-01-01", folderPath: "" },
          { id: "c1", name: "IMG_1.jpg", createdTime: "2026-02-01", folderPath: "Jobs" },
          { id: "c2", name: "IMG_2.jpg", createdTime: "2026-03-01", folderPath: "Jobs" },
        ]
  );
});

it("siteDomain strips scheme, www and path", () => {
  expect(siteDomain("https://www.acme.com/about")).toBe("acme.com");
  expect(siteDomain("acme.com")).toBe("acme.com");
  expect(siteDomain(null)).toBeNull();
});

describe("services (the client's own, never our packages)", () => {
  it("uses the Client Brain's Services we perform list", async () => {
    expect((await buildBlogContext("cla", now)).services).toEqual(["AC Repair", "Duct Cleaning"]);
    expect(servicesFromOnboarding).not.toHaveBeenCalled();
  });

  it("fills an empty list once from the onboarding form", async () => {
    (readServiceList as jest.Mock).mockReturnValueOnce([]);
    (servicesFromOnboarding as jest.Mock).mockResolvedValueOnce(["Drain Cleaning"]);
    const c = await buildBlogContext("cla", now);
    expect(saveServiceList).toHaveBeenCalledWith("cla", ["Drain Cleaning"], "onboarding");
    expect(c.blocked).toBeNull();
    expect(c.services).toEqual(["Drain Cleaning"]);
  });

  it("stops with Find with AI guidance when there is still no list", async () => {
    (readServiceList as jest.Mock).mockReturnValueOnce([]);
    expect((await buildBlogContext("cla", now)).blocked).toBe(BLOG_NO_SERVICES_BLOCK);
  });
});

describe("Approve topics before writing", () => {
  const gated = { ...cfg, approveTopicsFirst: true };

  it("with nothing queued, researches for approval instead of auto-picking", async () => {
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue(gated);
    const c = await buildBlogContext("cla", now);
    expect(c.mode).toBe("RESEARCH");
    expect(c.research?.autoPick).toBe(false);
  });

  it("stops quietly while a list waits for approval", async () => {
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue(gated);
    db.blogKeywordResearch.findFirst.mockResolvedValueOnce({ status: "PENDING_APPROVAL", rejectNote: null });
    expect((await buildBlogContext("cla", now)).blocked).toBe("AWAITING_KEYWORD_APPROVAL");
  });

  it("still writes an approved queued topic", async () => {
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue(gated);
    db.blogTopic.findFirst.mockResolvedValueOnce(queuedTopic);
    db.blogKeywordResearch.findFirst.mockResolvedValueOnce({ status: "PENDING_APPROVAL", rejectNote: null });
    expect((await buildBlogContext("cla", now)).mode).toBe("WRITE");
  });

  it("off (default): nothing queued → research that auto-picks", async () => {
    const c = await buildBlogContext("cla", now);
    expect(c.mode).toBe("RESEARCH");
    expect(c.research?.autoPick).toBe(true);
  });
});

it("returns NOT_DUE when nextDueAt is in the future", async () => {
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, nextDueAt: new Date("2026-10-20T00:00:00Z") });
  expect((await buildBlogContext("cla", now)).blocked).toBe("NOT_DUE");
});

it("works without WordPress (public post list instead)", async () => {
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, wpAppPasswordEnc: null });
  const c = await buildBlogContext("cla", now);
  expect(c.blocked).toBeNull();
  expect(c.wordpressConfigured).toBe(false);
  expect(wpListPosts).not.toHaveBeenCalled();
  expect(wpPublicList).toHaveBeenCalledWith("https://acme.com", "posts");
  expect(c.recentPosts[0]).toEqual({ title: "Pub", url: "https://acme.com/pub/", image: null });
});

it("a stale manual request doesn't bypass NOT_DUE", async () => {
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({
    ...cfg,
    nextDueAt: new Date("2026-10-20T00:00:00Z"),
    manualRequestedAt: new Date(now.getTime() - 2 * 3_600_000),
    manualMode: "WRITE",
  });
  expect((await buildBlogContext("cla", now)).blocked).toBe("NOT_DUE");
});

it("researches when nothing is queued (scheduled, due)", async () => {
  const c = await buildBlogContext("cla", now);
  expect(c.blocked).toBeNull();
  expect(c.mode).toBe("RESEARCH");
  expect(c.topic).toBeNull();
  expect(c.research).toEqual({
    autoPick: true,
    seedTopic: null,
    location: "Tampa,Florida,United States",
    gscQueries: [{ query: "ac repair tampa", impressions: 120, position: 8.2 }],
    publishedKeywords: ["old kw"],
    rejectNote: null,
  });
  expect(c.phone).toBe("813-555-0100");
  expect(c.sitePages).toEqual([{ title: "AC Repair", url: "https://acme.com/ac-repair/" }]);
  expect(c.channels).toEqual([
    { channel: "GBP", maxChars: 1500 },
    { channel: "X", maxChars: 280 },
  ]);
  expect(c.photos).toEqual([]); // only needed for writing
});

it("uses the location override from Blog settings", async () => {
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, location: "Brandon,Florida,United States" });
  expect((await buildBlogContext("cla", now)).research?.location).toBe("Brandon,Florida,United States");
});

it("a list awaiting approval doesn't stop a blog run: it researches + auto-picks", async () => {
  db.blogKeywordResearch.findFirst.mockResolvedValueOnce({ status: "PENDING_APPROVAL", rejectNote: null });
  const c = await buildBlogContext("cla", now);
  expect(c.blocked).toBeNull();
  expect(c.mode).toBe("RESEARCH");
  expect(c.research?.autoPick).toBe(true);
});

it("standalone research waits while a list is awaiting approval", async () => {
  db.blogKeywordResearch.findFirst.mockResolvedValueOnce({ status: "PENDING_APPROVAL", rejectNote: null });
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, manualRequestedAt: new Date(now.getTime() - 1000), manualMode: "RESEARCH" });
  expect((await buildBlogContext("cla", now)).blocked).toBe("AWAITING_KEYWORD_APPROVAL");
});

it("writes from the oldest queued topic with its research", async () => {
  db.blogTopic.findFirst.mockResolvedValue(queuedTopic);
  const c = await buildBlogContext("cla", now);
  expect(c.mode).toBe("WRITE");
  expect(c.topic).toMatchObject({ id: "t1", source: "RESEARCH", angle: "problem-solution", serpScore: 72, paa: ["Why?"] });
  expect(c.research).toBeNull();
  expect(c.recentPosts).toEqual([
    { title: "Hello", url: "https://acme.com/hello/", image: "https://acme.com/h.jpg" },
    { title: "Old", url: "https://acme.com/old/", image: null },
  ]);
  // Optimized first, then the client's own folder (newest first, minus duplicates).
  expect(c.photos).toEqual([
    { driveFileId: "f1", name: "acme_ac-repair_tampa-fl_01.jpg", source: "optimized", folder: "" },
    { driveFileId: "c2", name: "IMG_2.jpg", source: "client", folder: "Jobs" },
    { driveFileId: "c1", name: "IMG_1.jpg", source: "client", folder: "Jobs" },
  ]);
  expect(c.videos).toEqual([]); // no YouTube channel in Blog settings
  // Real 5-star reviews with enough text, first name + last initial.
  expect(c.reviews).toEqual([
    { id: "r1", name: "Josephine M.", text: expect.stringContaining("flushed our water heater"), date: "2026-09-01" },
  ]);
  // The site's posts carry their featured image for the Related Reading cards.
  expect(c.recentPosts.find((x) => x.title === "Hello")).toMatchObject({ image: "https://acme.com/h.jpg" });
});

it("lists the client's YouTube videos when a channel is set", async () => {
  db.blogTopic.findFirst.mockResolvedValue(queuedTopic);
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, youtubeChannel: "@acme" });
  const c = await buildBlogContext("cla", now);
  expect(c.videos).toEqual([{ youtubeId: "dQw4w9WgXcQ", title: "AC tune-up", publishedAt: "2026-09-01" }]);
});

it("a manual Create post with an empty queue researches + auto-picks instead of stopping", async () => {
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, manualRequestedAt: new Date(now.getTime() - 1000), manualMode: "WRITE" });
  const c = await buildBlogContext("cla", now);
  expect(c.blocked).toBeNull();
  expect(c.mode).toBe("RESEARCH");
  expect(c.research?.autoPick).toBe(true);
});

describe("a pinned topic (Write this post)", () => {
  const pinned = { ...cfg, manualRequestedAt: new Date(now.getTime() - 1000), manualMode: "WRITE", manualTopicId: "picked" };

  it("writes that topic, not the first queued", async () => {
    db.blogTopic.findFirst.mockResolvedValue({ ...queuedTopic, id: "picked" });
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue(pinned);
    const c = await buildBlogContext("cla", now);
    expect(c.topic?.id).toBe("picked");
    expect(db.blogTopic.findFirst.mock.calls.at(-1)[0].where).toEqual({ id: "picked", clientAccountId: "cla", status: "QUEUED" });
  });

  it("stops when the topic is gone, writing nothing else", async () => {
    db.blogTopic.findFirst.mockResolvedValue(null);
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue(pinned);
    const c = await buildBlogContext("cla", now);
    expect(c.blocked).toBe(TOPIC_GONE_BLOCK);
    expect(c.mode).not.toBe("RESEARCH");
  });

  it("a scheduled run ignores a leftover pin", async () => {
    db.blogTopic.findFirst.mockResolvedValue(queuedTopic);
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, manualTopicId: "picked" });
    await buildBlogContext("cla", now);
    expect(db.blogTopic.findFirst.mock.calls.at(-1)[0].where).toEqual({ clientAccountId: "cla", status: "QUEUED" });
  });
});

it("a manual research run uses the seed topic even when a topic is queued", async () => {
  db.blogTopic.findFirst.mockResolvedValue(queuedTopic);
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({
    ...cfg,
    nextDueAt: new Date("2026-12-01T00:00:00Z"),
    manualRequestedAt: new Date(now.getTime() - 1000),
    manualMode: "RESEARCH",
    manualSeedTopic: "duct cleaning",
  });
  const c = await buildBlogContext("cla", now);
  expect(c.mode).toBe("RESEARCH");
  expect(c.research?.autoPick).toBe(false);
  expect(c.research?.seedTopic).toBe("duct cleaning");
});

it("passes the last rejection note to the next research run", async () => {
  db.blogKeywordResearch.findFirst.mockResolvedValueOnce({ status: "REJECTED", rejectNote: "Focus on commercial" });
  expect((await buildBlogContext("cla", now)).research?.rejectNote).toBe("Focus on commercial");
});

describe("LOCAL posts", () => {
  const plan = {
    area: "Hyde Park",
    service: "AC Repair",
    reusedPair: false,
    requireDataFact: true,
    facts: { reviews: [{ id: "r1", name: "Ann B.", text: "Hyde Park" }], photos: [], gscQueries: [] },
    recentLocalPosts: [],
  };

  it("after a keyword post, a scheduled run writes a LOCAL post with no topic", async () => {
    db.blogPost.findFirst.mockResolvedValueOnce({ kind: "AUTHORITY" });
    db.blogTopic.findFirst.mockResolvedValueOnce(queuedTopic);
    (planLocalPost as jest.Mock).mockResolvedValueOnce(plan);
    const c = await buildBlogContext("cla", now);
    expect(c.mode).toBe("WRITE");
    expect(c.postKind).toBe("LOCAL");
    expect(c.local?.area).toBe("Hyde Park");
    expect(c.topic).toBeNull();
    expect(c.photos.length).toBeGreaterThan(0);
  });

  it("adds the area's older reviews to context.reviews so the post can quote them", async () => {
    db.blogPost.findFirst.mockResolvedValueOnce({ kind: "AUTHORITY" });
    (planLocalPost as jest.Mock).mockResolvedValueOnce({
      ...plan,
      facts: { ...plan.facts, reviews: [{ id: "r1", name: "Josephine M.", text: "dup" }, { id: "old9", name: "Ann B.", text: "Hyde Park job" }] },
    });
    const c = await buildBlogContext("cla", now);
    expect(c.reviews.map((r) => r.id)).toEqual(["r1", "old9"]);
    expect(c.reviews.find((r) => r.id === "old9")).toEqual({ id: "old9", name: "Ann B.", text: "Hyde Park job", date: null });
  });

  it("looks for the last kind among scheduled, non-rejected posts only", async () => {
    await buildBlogContext("cla", now);
    expect(db.blogPost.findFirst.mock.calls[0][0].where).toMatchObject({ clientAccountId: "cla", manual: false, status: { not: "REJECTED" } });
  });

  it("falls back to the keyword post with a note when no area has local data", async () => {
    db.blogPost.findFirst.mockResolvedValueOnce({ kind: "AUTHORITY" });
    db.blogTopic.findFirst.mockResolvedValueOnce(queuedTopic);
    const c = await buildBlogContext("cla", now);
    expect(c.postKind).toBe("AUTHORITY");
    expect(c.topic?.id).toBe("t1");
    expect(c.localSkippedNote).toBe("Local post skipped: no reviews, photos or search data mention any local area");
  });

  it("ignores Approve topics before writing on a LOCAL turn", async () => {
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, approveTopicsFirst: true });
    db.blogPost.findFirst.mockResolvedValueOnce({ kind: "AUTHORITY" });
    (planLocalPost as jest.Mock).mockResolvedValueOnce(plan);
    const c = await buildBlogContext("cla", now);
    expect(c.mode).toBe("WRITE");
    expect(c.postKind).toBe("LOCAL");
  });

  it("builds the Search Console scope from the client id and selects no magnetClientId", async () => {
    await buildBlogContext("cla", now);
    expect(loadGscScope).toHaveBeenCalledWith("cla");
    const select = db.clientAccount.findUnique.mock.calls[0][0].select;
    expect(select).not.toHaveProperty("magnetClientId");
  });

  it("without a Blog settings list, splits a comma service area into one area per city", async () => {
    db.clientAccount.findUnique.mockResolvedValueOnce({
      businessName: "Acme Air",
      website: "https://www.acme.com/",
      brain: null,
      aiContext: "x",
      project: { id: "p1" },
      serviceArea: "Plano, Frisco, McKinney TX",
      address: null,
      phone: null,
    });
    db.blogPost.findFirst.mockResolvedValueOnce({ kind: "AUTHORITY" });
    (planLocalPost as jest.Mock).mockResolvedValueOnce(plan);
    await buildBlogContext("cla", now);
    expect((planLocalPost as jest.Mock).mock.calls[0][0].areas).toEqual(["Plano, TX", "Frisco, TX", "McKinney, TX"]);
  });

  it("uses Blog settings local areas over the service area", async () => {
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, localAreas: ["Hyde Park"] });
    db.blogPost.findFirst.mockResolvedValueOnce({ kind: "AUTHORITY" });
    (planLocalPost as jest.Mock).mockResolvedValueOnce(plan);
    await buildBlogContext("cla", now);
    expect((planLocalPost as jest.Mock).mock.calls[0][0].areas).toEqual(["Hyde Park"]);
  });

  it("a manual LOCAL request passes the picked area and never checks the last kind", async () => {
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({
      ...cfg,
      nextDueAt: new Date("2026-12-01"),
      manualRequestedAt: new Date(now.getTime() - 60_000),
      manualMode: "LOCAL",
      manualSeedTopic: "Ybor City",
    });
    (planLocalPost as jest.Mock).mockResolvedValueOnce({ ...plan, area: "Ybor City", requireDataFact: false });
    const c = await buildBlogContext("cla", now);
    expect(db.blogPost.findFirst).not.toHaveBeenCalled();
    expect((planLocalPost as jest.Mock).mock.calls[0][0].forcedArea).toBe("Ybor City");
    expect(c.postKind).toBe("LOCAL");
    expect(c.local?.area).toBe("Ybor City");
  });

  it("a manual LOCAL request with no area to write about stops with guidance", async () => {
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({
      ...cfg,
      manualRequestedAt: new Date(now.getTime() - 60_000),
      manualMode: "LOCAL",
      manualSeedTopic: null,
    });
    const c = await buildBlogContext("cla", now);
    expect(c.blocked).toContain("Pick an area");
  });

  it("keyword runs say AUTHORITY, research runs say nothing", async () => {
    db.blogTopic.findFirst.mockResolvedValueOnce(queuedTopic);
    expect((await buildBlogContext("cla", now)).postKind).toBe("AUTHORITY");
    expect((await buildBlogContext("cla", now)).postKind).toBeNull();
  });
});
