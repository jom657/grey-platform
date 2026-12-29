import { fakeGbpDb, type FakeTables } from "./fake-gbp-db";

let db: ReturnType<typeof fakeGbpDb>;
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  get default() {
    return db.root;
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => db.scoped(id) }));
const externalIdsByClient = jest.fn();
jest.mock("@/lib/platform/data-source-ids", () => ({ externalIdsByClient: (...a: unknown[]) => externalIdsByClient(...a) }));
const isGbpConfigured = jest.fn();
const isGbpSetUp = jest.fn();
jest.mock("@/lib/gbp/oauth", () => ({
  isGbpConfigured: (...a: unknown[]) => isGbpConfigured(...a),
  isGbpSetUp: () => isGbpSetUp(),
}));
const checkClientLogins = jest.fn();
jest.mock("@/lib/platform/client-login", () => ({ checkClientLogins: (...a: unknown[]) => checkClientLogins(...a) }));

import { gbpCounts, loadGbpPage } from "../gbp";
import { PAGE_SIZE } from "../types";

const A = "agA";
const B = "agB";
const now = Date.now();
const daysAgo = (d: number) => new Date(now - d * 86_400_000);

function tables(): FakeTables {
  return {
    agency: [
      { id: A, name: "Agency Designs", kind: "WHITE_LABEL", features: ["tool:gbp"] },
      { id: B, name: "Glos Digital", kind: "WHITE_LABEL", features: ["tool:gbp"] },
      { id: "agC", name: "Off Agency", kind: "WHITE_LABEL", features: [] },
    ],
    clientAccount: [
      { id: "cA1", agencyId: A, businessName: "Alpha", status: "ACTIVE", agency: { features: ["tool:gbp"] } },
      { id: "cA2", agencyId: A, businessName: "Bravo", status: "ACTIVE", agency: { features: ["tool:gbp"] } },
      { id: "cA3", agencyId: A, businessName: "Charlie", status: "ACTIVE", agency: { features: ["tool:gbp"] } },
      { id: "cA4", agencyId: A, businessName: "Delta", status: "CANCELLED", agency: { features: ["tool:gbp"] } },
      { id: "cB1", agencyId: B, businessName: "Echo", status: "ACTIVE", agency: { features: ["tool:gbp"] } },
      { id: "cC1", agencyId: "agC", businessName: "Foxtrot", status: "ACTIVE", agency: { features: [] } },
    ],
    gbpAutomationConfig: [
      {
        clientAccountId: "cA1", enabled: true, replyMode: "AUTO_POST", autoPostMinStars: 4,
        postsEnabled: true, postAutoPublish: false, nextPostAt: daysAgo(-2),
      },
      { clientAccountId: "cA3", enabled: true, replyMode: "MANUAL", autoPostMinStars: 4, postsEnabled: false, postAutoPublish: false, nextPostAt: null },
      { clientAccountId: "cB1", enabled: true, replyMode: "AUTO_DRAFT", autoPostMinStars: 4, postsEnabled: false, postAutoPublish: false, nextPostAt: null },
    ],
    gbpPost: [
      { id: "pQ", clientAccountId: "cA1", status: "QUEUED", body: "Spring special", imageUrl: "https://img/x.jpg", createdAt: daysAgo(1), updatedAt: daysAgo(1), publishedAt: null, googlePostName: null, error: null },
      { id: "pPub", clientAccountId: "cA1", status: "PUBLISHED", body: "Published one", imageUrl: null, createdAt: daysAgo(4), updatedAt: daysAgo(3), publishedAt: daysAgo(3), googlePostName: "accounts/1/locations/2/localPosts/3", error: null },
      { id: "pFail", clientAccountId: "cA3", status: "FAILED", body: "Failed one", imageUrl: null, createdAt: daysAgo(2), updatedAt: daysAgo(1), publishedAt: null, googlePostName: null, error: "403 PERMISSION_DENIED location" },
      { id: "pCancelled", clientAccountId: "cA4", status: "QUEUED", body: "Cancelled client", imageUrl: null, createdAt: daysAgo(1), updatedAt: daysAgo(1), publishedAt: null, googlePostName: null, error: null },
      { id: "pB", clientAccountId: "cB1", status: "PUBLISHED", body: "B post", imageUrl: null, createdAt: daysAgo(1), updatedAt: daysAgo(1), publishedAt: daysAgo(1), googlePostName: null, error: null },
    ],
    gbpReviewRecord: [
      { id: "r1", reviewId: "rev1", clientAccountId: "cA3", reviewer: "Sam", starRating: 5, comment: "Great", replyState: "DRAFTED", draftText: "Thanks Sam", draftedAt: daysAgo(0.5), createdAt: daysAgo(3), postedAt: null, ownerReplyComment: null },
      { id: "r2", reviewId: "rev2", clientAccountId: "cA1", reviewer: "Lee", starRating: 4, comment: "Good", replyState: "POSTED", draftText: null, draftedAt: null, createdAt: daysAgo(6), postedAt: daysAgo(5), ownerReplyComment: "Thank you Lee" },
    ],
    portalRunNow: [],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  db = fakeGbpDb(tables());
  // cA2 has no GBP id; everyone else has one.
  externalIdsByClient.mockImplementation(async (_s: string, where: { id: { in: string[] } }) =>
    where.id.in.filter((id) => id !== "cA2").map((id) => ({ clientAccountId: id, agencyId: id.startsWith("cA") ? A : B, ids: [`loc-${id}`] })),
  );
  // Echo's login (agency B) isn't working.
  isGbpSetUp.mockReturnValue(true);
  checkClientLogins.mockImplementation(async (ids: string[]) =>
    new Map(ids.map((id) => [id, id === "cB1" ? { ok: false, code: "broken" } : { ok: true, kind: "AGENCY" }])),
  );
});

describe("loadGbpPage", () => {
  it("hides raw post errors from agency users", async () => {
    const d = await loadGbpPage(A, "history", 1, { rawErrors: false });
    expect(d.history!.items[0].error).toBe("Publishing failed. Try again, or ask your account manager.");
    expect((await loadGbpPage(A, "history", 1, { rawErrors: true })).history!.items[0].error).toBe("403 PERMISSION_DENIED location");
  });

  it("only lists the agency's ACTIVE clients, problem first", async () => {
    const d = await loadGbpPage(A, "clients", 1, { rawErrors: false });
    expect(d.clients!.items.map((r) => r.businessName)).toEqual(["Charlie", "Bravo", "Alpha"]);
    expect(d.clients!.items.map((r) => r.status)).toEqual(["problem", "setup", "on"]);
    expect(d.counts.clients).toBe(3);
    const [charlie, bravo, alpha] = d.clients!.items;
    expect(charlie.problem).toBe("A post failed to publish");
    expect(bravo.fixHref).toBe("/portal/clients/cA2?tab=setup");
    expect(alpha).toMatchObject({
      fixHref: null,
      mode: "Posts replies ≥ 4★ · posts need approval",
      last: daysAgo(3).toISOString(),
      next: daysAgo(-2).toISOString(),
    });
    expect(charlie.mode).toBe("Replies by hand");
    // Never touches the unscoped client for agency data.
    expect(db.root.clientAccount.findMany).not.toHaveBeenCalled();
  });

  it("a client switched off shows no next automatic post, only one already scheduled", async () => {
    const t = tables();
    t.gbpAutomationConfig[0].enabled = false;
    db = fakeGbpDb(t);
    const alpha = (await loadGbpPage(A, "clients", 1, { rawErrors: false })).clients!.items.find((r) => r.clientAccountId === "cA1");
    expect(alpha).toMatchObject({ status: "off", next: null });
    expect(alpha!.mode).not.toContain("posts need approval");
  });

  it("a client with a GBP id but no working login needs setup at the accounts page", async () => {
    const d = await loadGbpPage(B, "clients", 1, { rawErrors: false });
    expect(d.clients!.items).toEqual([
      expect.objectContaining({ clientAccountId: "cB1", status: "setup", fixHref: "/portal/settings?tab=accounts", mode: "Drafts replies" }),
    ]);
  });

  it("To review: queued posts and drafted replies of ACTIVE clients, newest first", async () => {
    const d = await loadGbpPage(A, "review", 1, { rawErrors: false });
    expect(d.counts.review).toBe(2);
    expect(d.review!.items).toEqual([
      expect.objectContaining({ kind: "reply", id: "rev1", clientAccountId: "cA3", businessName: "Charlie", reviewer: "Sam", starRating: 5, draftText: "Thanks Sam" }),
      expect.objectContaining({ kind: "post", id: "pQ", clientAccountId: "cA1", businessName: "Alpha", body: "Spring special", imageUrl: "https://img/x.jpg" }),
    ]);
    expect(JSON.stringify(d)).not.toContain("Cancelled client");
  });

  it("History: published and failed posts plus posted replies, newest first", async () => {
    const d = await loadGbpPage(A, "history", 1, { rawErrors: true });
    expect(d.counts.history).toBe(3);
    expect(d.history!.items.map((i) => [i.kind, i.id])).toEqual([
      ["post", "pFail"],
      ["post", "pPub"],
      ["reply", "rev2"],
    ]);
    expect(d.history!.items[2]).toMatchObject({ text: "Thank you Lee", error: null, businessName: "Alpha" });
  });

  it("scheduled post shows in History and next", async () => {
    const t = tables();
    const soon = new Date(now + 2 * 3_600_000);
    const later = new Date(now + 5 * 86_400_000);
    t.gbpPost.push(
      { id: "pSch", clientAccountId: "cA3", status: "SCHEDULED", body: "Holiday hours", imageUrl: null, createdAt: daysAgo(0.1), updatedAt: daysAgo(0.1), publishedAt: null, googlePostName: null, error: null, scheduledFor: soon },
      { id: "pSch2", clientAccountId: "cA3", status: "SCHEDULED", body: "New year", imageUrl: null, createdAt: daysAgo(0.2), updatedAt: daysAgo(0.2), publishedAt: null, googlePostName: null, error: null, scheduledFor: later },
    );
    db = fakeGbpDb(t);
    const h = await loadGbpPage(A, "history", 1, { rawErrors: false });
    expect(h.counts.history).toBe(5);
    expect(h.counts.review).toBe(2); // a scheduled post isn't waiting for review
    const sch = h.history!.items.find((i) => i.id === "pSch")!;
    expect(sch).toMatchObject({ kind: "post", text: "Holiday hours", at: soon.toISOString(), error: null, url: null });
    expect(sch.note).toBe(`Scheduled for ${soon.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} UTC`);
    expect(h.history!.items.find((i) => i.id === "pPub")!.note).toBeNull();
    // Charlie has posts off, but its earliest scheduled post is still its next run.
    const c = await loadGbpPage(A, "clients", 1, { rawErrors: false });
    expect(c.clients!.items.find((r) => r.clientAccountId === "cA3")!.next).toBe(soon.toISOString());
    // Alpha (posts on, nothing scheduled) keeps its cadence date.
    expect(c.clients!.items.find((r) => r.clientAccountId === "cA1")!.next).toBe(daysAgo(-2).toISOString());
  });

  it("an earlier scheduled post wins over the cadence date", async () => {
    const t = tables();
    const soon = new Date(now + 3_600_000);
    t.gbpPost.push({ id: "pSchA", clientAccountId: "cA1", status: "SCHEDULED", body: "x", imageUrl: null, createdAt: daysAgo(0.1), updatedAt: daysAgo(0.1), publishedAt: null, googlePostName: null, error: null, scheduledFor: soon });
    db = fakeGbpDb(t);
    const c = await loadGbpPage(A, "clients", 1, { rawErrors: false });
    expect(c.clients!.items.find((r) => r.clientAccountId === "cA1")!.next).toBe(soon.toISOString());
  });

  it("only loads the tab asked for, and lists add-clients candidates", async () => {
    const d = await loadGbpPage(A, "review", 1, { rawErrors: false });
    expect(d.clients).toBeUndefined();
    expect(d.history).toBeUndefined();
    expect(checkClientLogins).not.toHaveBeenCalled();
    // ACTIVE clients without an enabled config.
    expect(d.candidates).toEqual([{ id: "cA2", businessName: "Bravo" }]);
  });

  it("pages history 50 at a time and clamps a page past the end", async () => {
    const t = tables();
    for (let i = 0; i < 60; i++) {
      t.gbpPost.push({ id: `old${i}`, clientAccountId: "cA1", status: "PUBLISHED", body: `old ${i}`, imageUrl: null, createdAt: daysAgo(10 + i), updatedAt: daysAgo(10 + i), publishedAt: daysAgo(10 + i), googlePostName: null, error: null });
    }
    db = fakeGbpDb(t);
    const p2 = await loadGbpPage(A, "history", 99, { rawErrors: false });
    expect(p2.history).toMatchObject({ page: 2, pages: 2, total: 63 });
    expect(p2.history!.items).toHaveLength(63 - PAGE_SIZE);
    expect(p2.history!.items.at(-1)!.id).toBe("old59");
  });
});

describe("login checks", () => {
  it("checks every client's login in one batch, never one call per client", async () => {
    await loadGbpPage(A, "clients", 1, { rawErrors: false });
    expect(checkClientLogins).toHaveBeenCalledTimes(1);
    // Only clients with a GBP id need a login (cA2 has none).
    expect([...checkClientLogins.mock.calls[0][0]].sort()).toEqual(["cA1", "cA3"]);
    expect(checkClientLogins.mock.calls[0][1]).toBe("GOOGLE_GBP");
    expect(isGbpConfigured).not.toHaveBeenCalled();
  });

  it("gbpCounts across agencies is still one batch", async () => {
    await gbpCounts("all");
    expect(checkClientLogins).toHaveBeenCalledTimes(1);
    expect(isGbpConfigured).not.toHaveBeenCalled();
  });

  it("GBP sign-in not set up on this server: every client with an id needs setup, no login checks", async () => {
    isGbpSetUp.mockReturnValue(false);
    const d = await loadGbpPage(A, "clients", 1, { rawErrors: false });
    expect(d.clients!.items.map((r) => [r.businessName, r.status, r.fixHref])).toEqual([
      ["Alpha", "setup", "/portal/settings?tab=accounts"],
      ["Bravo", "setup", "/portal/clients/cA2?tab=setup"],
      ["Charlie", "setup", "/portal/settings?tab=accounts"],
    ]);
    expect(checkClientLogins).not.toHaveBeenCalled();
  });

  it("a failed batch reads as needs setup instead of failing the page", async () => {
    checkClientLogins.mockRejectedValue(new Error("db down"));
    const d = await loadGbpPage(A, "clients", 1, { rawErrors: false });
    expect(d.clients!.items.find((r) => r.businessName === "Alpha")!.status).toBe("setup");
  });
});

describe("gbpCounts", () => {
  it("gbpCounts groups by agency", async () => {
    expect(await gbpCounts("all")).toEqual([
      { agencyId: A, on: 1, setup: 1, problem: 1, review: 2 },
      { agencyId: B, on: 0, setup: 1, problem: 0, review: 0 },
    ]);
  });

  it("limits to the agencies asked for", async () => {
    expect(await gbpCounts([B])).toEqual([{ agencyId: B, on: 0, setup: 1, problem: 0, review: 0 }]);
  });
});
