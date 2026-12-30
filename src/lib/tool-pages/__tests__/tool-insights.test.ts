// The numbers in the Clients tabs' charts, columns and opened rows: right window, right client, and
// only the agency's own (tenant-scoped reads).
import { fakeToolDb } from "./fake-content-db";
import { addTo, emptyBuckets } from "../buckets";
import { loadGbpInsights } from "../gbp-insights";
import { loadContentInsights } from "../content-insights";
import { loadSeoInsights } from "../seo-insights";
import { loadMapInsights } from "../map-insights";
import { replyOutcome } from "@/lib/gbp/reply-rule";

jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
const now = new Date("2026-12-31T15:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
const base = {
  agency: [{ id: "agA" }, { id: "agB" }],
  clientAccount: [
    { id: "cA", agencyId: "agA", businessName: "Alpha", status: "ACTIVE" },
    { id: "cB", agencyId: "agB", businessName: "Bravo", status: "ACTIVE" },
  ],
};
/** Agency A's scoped db over these tables. */
const dbOf = (t: Record<string, Row[]>) => fakeToolDb({ ...structuredClone(base), ...t } as Record<string, Row[]>).scoped("agA") as any;
const sum = (rows: Row[], key: string) => rows.reduce((n, r) => n + r[key], 0);

describe("buckets", () => {
  it("covers the window up to today and leaves out what is outside it", () => {
    const b = emptyBuckets(now, 12, 7, ["x"] as const);
    expect([b.length, b[0].day, b[11].day]).toEqual([12, "2026-10-09", "2026-12-25"]);
    addTo(b, 7, now, "x");
    addTo(b, 7, "2026-10-09T00:00:00Z", "x");
    addTo(b, 7, "2026-10-08T23:59:00Z", "x");
    expect([b[0].x, b[11].x, sum(b, "x")]).toEqual([1, 1, 2]);
  });
});

describe("Business Profile", () => {
  const review = (id: string, clientAccountId: string, stars: number, days: number, over: Row = {}): Row => ({
    id, reviewId: id, clientAccountId, reviewer: "Pat", starRating: stars, comment: "Nice", reviewCreateTime: ago(days),
    replyState: "NONE", draftText: null, ownerReplyComment: null, ...over,
  });
  const tables = () => ({
    gbpAutomationConfig: [
      { id: "g1", clientAccountId: "cA", monitorEnabled: true, replyMode: "AUTO_POST", autoPostMinStars: 4, negativeThreshold: 3, postsEnabled: true, postCadence: "BIWEEKLY", postAutoPublish: false },
    ],
    gbpPost: [{ id: "p1", clientAccountId: "cA", status: "QUEUED" }, { id: "pB", clientAccountId: "cB", status: "QUEUED" }],
    gbpReviewRecord: [
      review("r1", "cA", 5, 1, { replyState: "POSTED", ownerReplyComment: "Thanks!", draftText: "old draft" }),
      review("r2", "cA", 2, 2, { replyState: "DRAFTED", draftText: "Sorry to hear that" }),
      review("r3", "cA", 4, 60, { comment: null }),
      review("r4", "cA", 5, 300),
      review("rB", "cB", 1, 1, { comment: "B secret" }),
    ],
  });

  it("counts 30 days of reviews and what waits, for this agency only", async () => {
    // cB is asked for on purpose: the scoped db must not answer.
    const d = await loadGbpInsights(dbOf(tables()), ["cA", "cB"], now);
    expect([sum(d.days, "good"), sum(d.days, "low")]).toEqual([1, 1]);
    expect(d.byClient.cA).toMatchObject({ newReviews: 2, waiting: 2, monitored: true, posts: { on: true, cadence: "every 2 weeks", approve: true } });
    expect(d.byClient.cB).toMatchObject({ newReviews: 0, waiting: 0, recent: [] });
    expect(JSON.stringify(d)).not.toContain("B secret");
  });

  it("shows the reply on Google, else the draft, and nothing older than 6 months", async () => {
    const { recent } = (await loadGbpInsights(dbOf(tables()), ["cA"], now)).byClient.cA;
    expect(recent.map((r) => [r.id, r.state, r.reply])).toEqual([["r1", "replied", "Thanks!"], ["r2", "drafted", "Sorry to hear that"], ["r3", "none", null]]);
  });

  it("says by star rating what happens to the reply", () => {
    const all = (replyMode: "MANUAL" | "AUTO_DRAFT" | "AUTO_POST", autoPostMinStars = 4) =>
      [1, 2, 3, 4, 5].map((n) => replyOutcome(n, { replyMode, autoPostMinStars, negativeThreshold: 3 }));
    expect(all("MANUAL")).toEqual(Array(5).fill("hand"));
    expect(all("AUTO_DRAFT")).toEqual(Array(5).fill("draft"));
    expect(all("AUTO_POST")).toEqual(["draft", "draft", "draft", "post", "post"]);
    // A review at the negative threshold is never posted, whatever the minimum says.
    expect(all("AUTO_POST", 1)).toEqual(["draft", "draft", "draft", "post", "post"]);
  });
});

describe("Content", () => {
  const post = (id: string, clientAccountId: string, status: string, created: number, published: number | null, over: Row = {}): Row => ({
    id, clientAccountId, title: id, status, createdAt: ago(created), publishedAt: published === null ? null : ago(published), wpUrl: null, reviewNotes: "secret note", ...over,
  });
  const tables = () => ({
    automation: [], automationClient: [],
    blogAutomationConfig: [{ id: "b1", clientAccountId: "cA", autoPublish: false, approveTopicsFirst: true, wpAppPasswordEnc: "enc:x" }],
    blogTopic: [
      { id: "t2", clientAccountId: "cA", topic: "Second", keyword: null, status: "QUEUED", position: 2, createdAt: ago(3) },
      { id: "t1", clientAccountId: "cA", topic: "First", keyword: "drain", status: "QUEUED", position: 1, createdAt: ago(1) },
      { id: "t0", clientAccountId: "cA", topic: "Used", status: "USED", position: 0, createdAt: ago(9) },
      { id: "tB", clientAccountId: "cB", topic: "B topic", status: "QUEUED", position: 0, createdAt: ago(1) },
    ],
    blogPost: [
      post("live", "cA", "PUBLISHED", 9, 8, { wpUrl: "https://a.example/live" }),
      post("draft", "cA", "PENDING_APPROVAL", 200, null),
      post("old", "cA", "PUBLISHED", 200, 190),
      post("rejected", "cA", "REJECTED", 2, null),
      post("B post", "cB", "PUBLISHED", 2, 1),
    ],
    socialPost: [],
    clientSocialPost: [
      { id: "s1", clientAccountId: "cA", status: "PUBLISHED", publishedAt: ago(1) },
      { id: "s2", clientAccountId: "cA", status: "FAILED", publishedAt: null },
    ],
    blogKeywordResearch: [{ id: "k1", clientAccountId: "cA", status: "PENDING_APPROVAL", createdAt: ago(1) }],
  });

  it("counts published posts, what waits, and lists topics in the writer's order", async () => {
    const d = await loadContentInsights(dbOf(tables()), [{ id: "cA", missing: [] }, { id: "cB", missing: [] }], now);
    expect([sum(d.weeks, "blog"), sum(d.weeks, "social")]).toEqual([1, 1]);
    // An old draft still waits, so it counts and shows; an old published post doesn't.
    expect(d.byClient.cA).toMatchObject({ published: 2, waiting: 2, queued: 2, ideasId: "k1", approveTopics: true, approvePosts: true });
    expect(d.byClient.cA.topics.map((t) => t.topic)).toEqual(["First", "Second"]);
    expect(d.byClient.cA.recent.map((p) => [p.title, p.status])).toEqual([["live", "Published"], ["draft", "To review"]]);
    expect(JSON.stringify(d)).not.toMatch(/B topic|B post|enc:x|secret note/);
  });
});

describe("SEO Fixes", () => {
  const fix = (id: string, clientAccountId: string, status: string, gain: number, over: Row = {}): Row => ({
    id, clientAccountId, type: "TITLE_META", status, pageUrlRaw: `https://a.example/${id}`, query: null, expectedGain: gain, gainLabel: null,
    evidence: {}, liveCheck: null, createdAt: ago(50), doneAt: null, result: null, ...over,
  });

  it("puts the biggest open fixes first and adds up only measured results", async () => {
    const db = dbOf({
      seoFix: [
        fix("small", "cA", "OPEN", 2), fix("big", "cA", "OPEN", 40),
        fix("d1", "cA", "DONE", 0, { doneAt: ago(40), result: { deltaClicks: 30, deltaCtr: 0, deltaPosition: 0 } }),
        fix("d2", "cA", "DONE", 0, { doneAt: ago(100), result: { deltaClicks: -8, deltaCtr: 0, deltaPosition: 0 } }),
        fix("d3", "cA", "DONE", 0, { doneAt: ago(3) }),
        fix("skipped", "cA", "SKIPPED", 9), fix("fB", "cB", "OPEN", 99),
      ],
    });
    const d = await loadSeoInsights(db, [{ id: "cA", businessName: "Alpha" }, { id: "cB", businessName: "Bravo" }], now);
    expect(d.byClient.cA.top.map((f) => f.id)).toEqual(["big", "small"]);
    expect(d.byClient.cA).toMatchObject({ open: 2, doneCount: 3, clicks: 22 });
    // d2 is outside the 12 weeks of the chart.
    expect(sum(d.weeks, "done")).toBe(2);
    expect(d.byClient.cB).toMatchObject({ open: 0, clicks: null });
  });
});

describe("Map grids", () => {
  const run = (id: string, gridId: string, days: number, ranks: (number | null)[], over: Row = {}): Row => ({
    id, gridId, source: "PLATFORM", status: "DONE", ranAt: ago(days), geometryVersion: 1, gridSize: 3, keywords: [{ keyword: "plumber", ranks }], ...over,
  });
  const nine = (top3: number): (number | null)[] => Array.from({ length: 9 }, (_, i) => (i < top3 ? 2 : i < 8 ? 7 : null));
  const grid = { id: "g1", clientAccountId: "cA", geometryVersion: 1, keywords: ["plumber"] };
  const load = (runs: Row[], grids = [grid]) =>
    loadMapInsights(dbOf({ mapGrid: [{ ...grid }, { ...grid, id: "gB", clientAccountId: "cB" }], mapGridRun: runs }), grids);

  it("reads the latest scan and compares it with the first one, or the baseline", async () => {
    const d = await load([run("r3", "g1", 1, nine(6)), run("r2", "g1", 30, nine(3)), run("r1", "g1", 60, nine(1))]);
    expect(d.bands).toEqual({ top3: 6, top10: 2, top20: 0, none: 1 });
    // (6 x 2 + 2 x 7 + 21) / 9
    expect(d.byClient.cA).toMatchObject({ top3: 67, before: 11, avgRank: 5.2, map: { keyword: "plumber", size: 3 } });
    const based = await load([run("r3", "g1", 1, nine(6)), run("r2", "g1", 30, nine(3), { baseline: true }), run("r1", "g1", 60, nine(1))]);
    expect(based.byClient.cA.before).toBe(33);
  });

  it("leaves out scans of another shape, failed scans and keywords no longer tracked", async () => {
    const d = await load([
      run("r3", "g1", 1, nine(6), { status: "FAILED" }),
      run("r2", "g1", 2, nine(3), { keywords: [{ keyword: "plumber", ranks: nine(3) }, { keyword: "old word", ranks: nine(9) }] }),
      run("r1", "g1", 30, nine(9), { geometryVersion: 0 }),
    ]);
    expect(d.byClient.cA).toMatchObject({ top3: 33, before: null });
  });

  it("doesn't compare when a keyword is new since the first scan", async () => {
    const both = [{ keyword: "plumber", ranks: nine(6) }, { keyword: "drains", ranks: nine(3) }];
    const d = await load([run("r2", "g1", 1, [], { keywords: both }), run("r1", "g1", 30, nine(3))], [{ ...grid, keywords: ["plumber", "drains"] }]);
    expect(d.byClient.cA).toMatchObject({ top3: 50, before: null });
  });

  it("no scan, no numbers; another agency's scan is never read", async () => {
    const d = await load([run("rB", "gB", 1, nine(9))], [grid, { ...grid, id: "gB", clientAccountId: "cB" }]);
    expect(d).toEqual({ bands: { top3: 0, top10: 0, top20: 0, none: 0 }, byClient: {} });
  });
});
