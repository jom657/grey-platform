import { fakeContentDb, type ContentTables } from "./fake-content-db";

let db: ReturnType<typeof fakeContentDb>;
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  get default() {
    return db.root;
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => db.scoped(id) }));
// content-runs is loaded for readinessOf; its run plumbing isn't used here.
jest.mock("@/lib/blog/run", () => ({ runBlogSkillFor: jest.fn() }));
jest.mock("@/lib/clients/service-list", () => ({
  readServiceList: (row: { brain: { serviceList?: string[] } | null }) => row.brain?.serviceList ?? [],
}));
jest.mock("@/lib/automations/run-client", () => ({ activeRunsByClient: jest.fn(async () => new Map()) }));

import { contentCounts, loadContentPage } from "../content";
import { PAGE_SIZE } from "../types";

const A = "agA";
const B = "agB";
const now = Date.now();
const daysAgo = (d: number) => new Date(now - d * 86_400_000);
const ready = { aiContext: "Plumber in Tampa", website: "https://a.example", brain: { serviceList: ["Drains"] } };
const notReady = { aiContext: null, website: null, brain: null };

function tables(): ContentTables {
  return {
    agency: [
      { id: A, name: "Agency Designs", kind: "WHITE_LABEL", features: ["tool:content", "automation:blog-social"] },
      { id: B, name: "Glos Digital", kind: "WHITE_LABEL", features: ["tool:content"] },
      { id: "agC", name: "Off Agency", kind: "WHITE_LABEL", features: [] },
    ],
    clientAccount: [
      { id: "cA1", agencyId: A, businessName: "Alpha", status: "ACTIVE", ...ready },
      { id: "cA2", agencyId: A, businessName: "Bravo", status: "ACTIVE", ...notReady },
      { id: "cA3", agencyId: A, businessName: "Charlie", status: "ACTIVE", ...ready },
      { id: "cA4", agencyId: A, businessName: "Delta", status: "CANCELLED", ...ready },
      { id: "cA5", agencyId: A, businessName: "Echo", status: "ACTIVE", ...ready },
      { id: "cB1", agencyId: B, businessName: "Foxtrot", status: "ACTIVE", ...ready },
      { id: "cC1", agencyId: "agC", businessName: "Golf", status: "ACTIVE", ...ready },
    ],
    automation: [{ id: "auto-blog", key: "blog-social" }, { id: "auto-other", key: "seo-autopilot" }],
    automationClient: [
      { id: "ac1", automationId: "auto-blog", clientAccountId: "cA1", enabled: true },
      { id: "ac2", automationId: "auto-blog", clientAccountId: "cA2", enabled: true },
      { id: "ac3", automationId: "auto-blog", clientAccountId: "cA3", enabled: true },
      { id: "ac4", automationId: "auto-blog", clientAccountId: "cA4", enabled: true },
      { id: "ac5", automationId: "auto-blog", clientAccountId: "cA5", enabled: false },
      { id: "ac6", automationId: "auto-other", clientAccountId: "cA5", enabled: true },
      { id: "ac7", automationId: "auto-blog", clientAccountId: "cB1", enabled: true },
    ],
    blogAutomationConfig: [
      { id: "cfg1", clientAccountId: "cA1", cadence: "WEEKLY", autoPublish: true, nextDueAt: daysAgo(-3), wpAppPasswordEnc: "enc:secret-1", wpSiteUrl: "https://a.example", wpUsername: "admin" },
      { id: "cfg3", clientAccountId: "cA3", cadence: "MONTHLY", autoPublish: false, nextDueAt: null, wpAppPasswordEnc: "enc:secret-3" },
    ],
    blogTopic: [],
    blogPost: [
      { id: "pQ", clientAccountId: "cA1", title: "Drain tips", status: "PENDING_APPROVAL", createdAt: daysAgo(1), updatedAt: daysAgo(1), publishedAt: null, wpUrl: null, error: null, reviewNotes: "Check the price" },
      { id: "pCR", clientAccountId: "cA3", title: "Client wants edits", status: "CHANGES_REQUESTED", createdAt: daysAgo(2), updatedAt: daysAgo(2), publishedAt: null, wpUrl: null, error: null, reviewNotes: null },
      { id: "pPub", clientAccountId: "cA1", title: "Published one", status: "PUBLISHED", createdAt: daysAgo(10), updatedAt: daysAgo(9), publishedAt: daysAgo(9), wpUrl: "https://a.example/published-one", error: null, reviewNotes: "secret note" },
      { id: "pFail", clientAccountId: "cA3", title: "Failed one", status: "FAILED", createdAt: daysAgo(3), updatedAt: daysAgo(2), publishedAt: null, wpUrl: null, error: "401 rest_cannot_create for admin@info@team.marketing" },
      { id: "pPart", clientAccountId: "cA1", title: "Partial one", status: "PARTIAL", createdAt: daysAgo(6), updatedAt: daysAgo(5), publishedAt: daysAgo(5), wpUrl: "https://a.example/partial", error: null },
      { id: "pGone", clientAccountId: "cA4", title: "Cancelled client post", status: "PENDING_APPROVAL", createdAt: daysAgo(1), updatedAt: daysAgo(1), publishedAt: null, wpUrl: null, error: null },
      { id: "pB", clientAccountId: "cB1", title: "B draft", status: "PENDING_APPROVAL", createdAt: daysAgo(1), updatedAt: daysAgo(1), publishedAt: null, wpUrl: null, error: null },
    ],
    socialPost: [],
    blogKeywordResearch: [
      { id: "kA", clientAccountId: "cA1", status: "PENDING_APPROVAL", location: "Tampa,Florida,United States", seedTopic: "drains", rows: [{}, {}, {}], createdAt: daysAgo(0.5) },
      { id: "kOld", clientAccountId: "cA1", status: "APPROVED", location: "Tampa", seedTopic: null, rows: [], createdAt: daysAgo(20) },
    ],
    blogContentRun: [
      { id: "r1", clientAccountId: "cA1", kind: "WRITE_NEXT", status: "DONE", startedAt: daysAgo(4) },
      { id: "r0", clientAccountId: "cA1", kind: "WRITE_NEXT", status: "FAILED", startedAt: daysAgo(8) },
      { id: "r3", clientAccountId: "cA3", kind: "WRITE_NEXT", status: "DONE", startedAt: daysAgo(1) },
      { id: "r5", clientAccountId: "cA5", kind: "WRITE_NEXT", status: "FAILED", startedAt: daysAgo(1) },
    ],
    portalRunNow: [],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  db = fakeContentDb(tables());
});

describe("loadContentPage", () => {
  it("Clients: the agency's ACTIVE clients enrolled in Blog & Social, problem and setup first", async () => {
    const d = await loadContentPage(A, "clients", 1, { rawErrors: false });
    expect(d.counts.clients).toBe(3);
    expect(d.clients!.items.map((r) => [r.businessName, r.status])).toEqual([
      ["Charlie", "problem"],
      ["Bravo", "setup"],
      ["Alpha", "on"],
    ]);
    const [charlie, bravo, alpha] = d.clients!.items;
    expect(charlie).toMatchObject({ problem: "A post failed to publish", mode: "Monthly · you approve", next: null, last: daysAgo(1).toISOString() });
    expect(bravo.fixHref).toBe("/portal/clients/cA2?tab=setup");
    expect(bravo.problem).toBe("Finish this client's setup: AI context, website, services");
    expect(alpha).toMatchObject({
      fixHref: null,
      mode: "Weekly · auto-publish",
      last: daysAgo(4).toISOString(),
      next: daysAgo(-3).toISOString(),
    });
    // An old failed run behind a newer good one is no problem.
    expect(alpha.problem).toBeNull();
    // Never reaches through the unscoped client for agency data.
    expect(db.root.clientAccount.findMany).not.toHaveBeenCalled();
  });

  it("the latest run failing is a problem", async () => {
    const t = tables();
    t.blogContentRun.push({ id: "r9", clientAccountId: "cA1", kind: "WRITE_NEXT", status: "FAILED", startedAt: daysAgo(0.1) });
    db = fakeContentDb(t);
    const d = await loadContentPage(A, "clients", 1, { rawErrors: false });
    expect(d.clients!.items.find((r) => r.clientAccountId === "cA1")).toMatchObject({ status: "problem", problem: "The last run failed" });
  });

  it("failed runs are read for the last 7 days only (the list can't grow forever)", async () => {
    const t = tables();
    // cA1's latest run failed, but 9 days ago: outside the problem window.
    t.blogContentRun = t.blogContentRun.filter((r) => r.clientAccountId !== "cA1");
    t.blogContentRun.push({ id: "rOld", clientAccountId: "cA1", kind: "WRITE_NEXT", status: "FAILED", startedAt: daysAgo(9) });
    db = fakeContentDb(t);
    const d = await loadContentPage(A, "clients", 1, { rawErrors: false });
    expect(d.clients!.items.find((r) => r.clientAccountId === "cA1")).toMatchObject({ status: "on", problem: null });
    const failedQuery = db.scoped(A).blogContentRun.findMany.mock.calls.map((c: unknown[]) => c[0] as { where: Record<string, unknown> }).find((a) => a.where.status === "FAILED");
    expect(failedQuery!.where.startedAt).toEqual({ gte: expect.any(Date) });
    const since = (failedQuery!.where.startedAt as { gte: Date }).gte.getTime();
    expect(Math.abs(since - (Date.now() - 7 * 86_400_000))).toBeLessThan(60_000);
  });

  it("one batched query per count: no per-client reads", async () => {
    await loadContentPage(A, "clients", 1, { rawErrors: false });
    const s = db.scoped(A);
    expect(s.clientAccount.findMany).toHaveBeenCalledTimes(1);
    expect(s.blogAutomationConfig.findMany).toHaveBeenCalledTimes(2); // the rows, and the opened rows
    expect(s.blogContentRun.groupBy).toHaveBeenCalledTimes(1);
    expect(s.blogContentRun.findFirst).not.toHaveBeenCalled();
    expect(s.blogAutomationConfig.findFirst).not.toHaveBeenCalled();
  });

  it("To review: drafts and client change requests plus keyword lists, ACTIVE clients only, newest first", async () => {
    const d = await loadContentPage(A, "review", 1, { rawErrors: false });
    expect(d.counts.review).toBe(3);
    expect(d.review!.items.map((i) => [i.kind, i.id])).toEqual([
      ["research", "kA"],
      ["post", "pQ"],
      ["post", "pCR"],
    ]);
    expect(d.review!.items[0]).toMatchObject({ businessName: "Alpha", ideas: 3, location: "Tampa,Florida,United States" });
    expect(d.review!.items[2]).toMatchObject({ businessName: "Charlie", title: "Client wants edits", status: "CHANGES_REQUESTED" });
    const json = JSON.stringify(d);
    expect(json).not.toContain("Cancelled client post");
    expect(json).not.toContain("B draft");
    expect(json).not.toContain("Check the price");
  });

  it("History: published, partial and failed posts with their link; raw errors only for the team", async () => {
    const d = await loadContentPage(A, "history", 1, { rawErrors: false });
    expect(d.counts.history).toBe(3);
    expect(d.history!.items.map((i) => i.id)).toEqual(["pFail", "pPart", "pPub"]);
    expect(d.history!.items[0].error).toBe("Publishing failed. Try again, or ask your account manager.");
    expect(d.history!.items[2]).toMatchObject({ url: "https://a.example/published-one", status: "PUBLISHED", error: null });
    const team = await loadContentPage(A, "history", 1, { rawErrors: true });
    expect(team.history!.items[0].error).toContain("rest_cannot_create");
  });

  it("social posts appear in History", async () => {
    const t = tables();
    t.clientSocialPost = [
      { id: "sPub", clientAccountId: "cA1", status: "PUBLISHED", channels: ["FACEBOOK", "INSTAGRAM"], results: [{ channel: "FACEBOOK", status: "PUBLISHED", externalId: "fb1", url: "https://www.facebook.com/fb1" }, { channel: "INSTAGRAM", status: "PUBLISHED", externalId: "ig1" }], error: null, scheduledFor: null, publishedAt: daysAgo(4), updatedAt: daysAgo(4), text: "secret copy" },
      { id: "sPart", clientAccountId: "cA3", status: "PARTIAL", channels: ["FACEBOOK", "INSTAGRAM"], results: [{ channel: "FACEBOOK", status: "PUBLISHED", externalId: "fb2" }, { channel: "INSTAGRAM", status: "FAILED", error: "(#10) Application does not have permission" }], error: "Instagram: (#10) Application does not have permission", scheduledFor: null, publishedAt: daysAgo(1.5), updatedAt: daysAgo(1.5) },
      { id: "sSched", clientAccountId: "cA1", status: "SCHEDULED", channels: ["LINKEDIN"], results: [], error: null, scheduledFor: daysAgo(-5), publishedAt: null, updatedAt: daysAgo(0.2) },
      { id: "sQueued", clientAccountId: "cA1", status: "QUEUED", channels: ["FACEBOOK"], results: [], error: null, scheduledFor: null, publishedAt: null, updatedAt: daysAgo(0.1) },
      { id: "sCancelled", clientAccountId: "cA1", status: "CANCELLED", channels: ["FACEBOOK"], results: [], error: null, scheduledFor: null, publishedAt: null, updatedAt: daysAgo(0.1) },
      { id: "sB", clientAccountId: "cB1", status: "PUBLISHED", channels: ["FACEBOOK"], results: [], error: null, scheduledFor: null, publishedAt: daysAgo(1), updatedAt: daysAgo(1) },
    ];
    db = fakeContentDb(t);
    const d = await loadContentPage(A, "history", 1, { rawErrors: false });
    expect(d.counts.history).toBe(6);
    expect(d.history!.items.map((i) => i.id)).toEqual(["sSched", "sPart", "pFail", "sPub", "pPart", "pPub"]);
    const byId = new Map(d.history!.items.map((i) => [i.id, i]));
    expect(byId.get("sPub")).toMatchObject({ title: "Social post", status: "PUBLISHED", channels: ["Facebook", "Instagram"], url: "https://www.facebook.com/fb1", error: null, at: daysAgo(4).toISOString() });
    // Agencies read the fixed outcome, never the provider's text; the team sees the raw error.
    expect(byId.get("sPart")).toMatchObject({ title: "Social post", status: "PARTIAL", channels: ["Facebook", "Instagram"], error: "Posted to Facebook. Instagram failed." });
    expect(byId.get("sSched")).toMatchObject({ status: "SCHEDULED", channels: ["LinkedIn"], at: daysAgo(-5).toISOString(), error: null });
    expect(JSON.stringify(d)).not.toContain("Application does not have permission");
    expect(JSON.stringify(d)).not.toContain("secret copy");
    const team = await loadContentPage(A, "history", 1, { rawErrors: true });
    expect(team.history!.items.find((i) => i.id === "sPart")!.error).toContain("Application does not have permission");
    // Agency B's social post never shows for agency A.
    expect(d.history!.items.map((i) => i.id)).not.toContain("sB");
  });

  it("only loads the tab asked for and lists add-clients candidates", async () => {
    const d = await loadContentPage(A, "review", 1, { rawErrors: false });
    expect(d.clients).toBeUndefined();
    expect(d.history).toBeUndefined();
    // ACTIVE, not enrolled (Echo's row is switched off).
    expect(d.candidates).toEqual([{ id: "cA5", businessName: "Echo" }]);
  });

  it("pages history 50 at a time and clamps a page past the end", async () => {
    const t = tables();
    for (let i = 0; i < 60; i++) {
      t.blogPost.push({ id: `old${i}`, clientAccountId: "cA1", title: `old ${i}`, status: "PUBLISHED", createdAt: daysAgo(30 + i), updatedAt: daysAgo(30 + i), publishedAt: daysAgo(30 + i), wpUrl: null, error: null });
    }
    db = fakeContentDb(t);
    const p2 = await loadContentPage(A, "history", 99, { rawErrors: false });
    expect(p2.history).toMatchObject({ page: 2, pages: 2, total: 63 });
    expect(p2.history!.items).toHaveLength(63 - PAGE_SIZE);
    expect(p2.history!.items.at(-1)!.id).toBe("old59");
  });

  it("no payload contains wpAppPassword or wpAppPasswordEnc, the grey address or review notes", async () => {
    for (const tab of ["review", "clients", "history"] as const) {
      const json = JSON.stringify(await loadContentPage(A, tab, 1, { rawErrors: false }));
      expect(json).not.toMatch(/wpAppPassword/);
      expect(json).not.toMatch(/secret/);
      expect(json).not.toContain("info@team.marketing");
      expect(json).not.toContain("reviewNotes");
    }
  });

  it("agency B sees only its own", async () => {
    const d = await loadContentPage(B, "review", 1, { rawErrors: false });
    expect(d.review!.items.map((i) => i.id)).toEqual(["pB"]);
    const c = await loadContentPage(B, "clients", 1, { rawErrors: false });
    expect(c.clients!.items.map((r) => r.clientAccountId)).toEqual(["cB1"]);
  });
});

describe("contentCounts", () => {
  it("groups by agency with tool:content on", async () => {
    expect(await contentCounts("all")).toEqual([
      { agencyId: A, on: 1, setup: 1, problem: 1, review: 3 },
      { agencyId: B, on: 1, setup: 0, problem: 0, review: 1 },
    ]);
  });

  it("limits to the agencies asked for", async () => {
    expect(await contentCounts([B])).toEqual([{ agencyId: B, on: 1, setup: 0, problem: 0, review: 1 }]);
  });
});
