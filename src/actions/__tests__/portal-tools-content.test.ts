const lookup: jest.Mock = jest.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
jest.mock("node:dns/promises", () => ({ lookup: (...a: unknown[]) => lookup(...a) }));
import { fakeContentDb, type ContentTables } from "@/lib/tool-pages/__tests__/fake-content-db";

let db: ReturnType<typeof fakeContentDb>;
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  get default() {
    return db.root;
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => db.scoped(id) }));
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/security/crypto", () => ({ encryptKey: (s: string) => `enc:${s}`, decryptKey: (s: string) => s.slice(4) }));
jest.mock("@/lib/blog/run", () => ({ runBlogSkillFor: jest.fn() }));
jest.mock("@/lib/clients/service-list", () => ({
  readServiceList: (row: { brain: { serviceList?: string[] } | null }) => row.brain?.serviceList ?? [],
}));
jest.mock("@/lib/automations/run-client", () => ({ activeRunsByClient: jest.fn(async () => new Map()) }));
const startBlogRun = jest.fn();
const blogRunRefusal = jest.fn();
jest.mock("@/lib/blog/content-runs", () => ({
  ...jest.requireActual("@/lib/blog/content-runs"),
  startBlogRun: (...a: unknown[]) => startBlogRun(...a),
  blogRunRefusal: (...a: unknown[]) => blogRunRefusal(...a),
}));
const publishBlogTargets = jest.fn();
jest.mock("@/lib/blog/publish", () => ({ publishBlogTargets: (...a: unknown[]) => publishBlogTargets(...a) }));
const approveResearch = jest.fn();
jest.mock("@/lib/blog/research/approve", () => ({ approveResearch: (...a: unknown[]) => approveResearch(...a) }));
const renderDesignedPost = jest.fn();
jest.mock("@/lib/blog/template/post", () => ({
  ...jest.requireActual("@/lib/blog/template/post"),
  renderDesignedPost: (...a: unknown[]) => renderDesignedPost(...a),
}));
jest.mock("@/lib/blog/media", () => ({
  ...jest.requireActual("@/lib/blog/media"),
  previewBlogHtml: (post: { id: string }, imageUrl?: (n: number) => string) => `<p>Article</p><img src="${(imageUrl ?? ((n: number) => `/api/blog/posts/${post.id}/media/${n}`))(1)}">`,
}));
const wpTestConnection = jest.fn();
const wpListCategories = jest.fn();
jest.mock("@/lib/wordpress/client", () => ({
  wpTestConnection: (...a: unknown[]) => wpTestConnection(...a),
  wpListCategories: (...a: unknown[]) => wpListCategories(...a),
}));
const detectSiteBrand = jest.fn();
jest.mock("@/lib/blog/template/detect", () => ({ detectSiteBrand: (...a: unknown[]) => detectSiteBrand(...a) }));
jest.mock("@/lib/blog/drive-delivery", () => ({
  driveDeliveryOn: (c: { deliverToDrive: boolean }, wp: boolean) => !wp || c.deliverToDrive,
}));

import {
  addPortalBlogTopic,
  approvePortalResearch,
  deletePortalBlogTopic,
  detectPortalBlogBrand,
  previewPortalBlogPalette,
  testPortalBlogWordPress,
  enrolPortalContentClients,
  getPortalBlogPost,
  getPortalBlogSettings,
  getPortalChooser,
  getPortalContentPage,
  listPortalKeywordResearch,
  movePortalBlogTopic,
  publishPortalBlogPost,
  rejectPortalBlogPost,
  rejectPortalResearch,
  runPortalContentNow,
  savePortalBlogSettings,
  setPortalBlogTopicParked,
  updatePortalBlogDraft,
} from "../portal-tools/content";
import { loadContentPage } from "@/lib/tool-pages/content";

const A = "agA";
const B = "agB";
const clientOfA = "cA";
const postOfA = "pA";
const researchOfA = "kA";
const topicOfA = "tA";
const NOT_FOUND = { ok: false, error: "Not found" };
const READ_ONLY = { ok: false, error: "Only admins and managers can change this" };
const FEATURE_OFF = { ok: false, error: "Content isn't turned on for your agency." };
const ASK_TO_ADD = { ok: false, error: "Ask your account manager to add clients." };
const ready = { aiContext: "Plumber", website: "https://a.example", brain: { serviceList: ["Drains"] } };

let t: ContentTables;
function tables(): ContentTables {
  return {
    agency: [
      { id: A, name: "Agency Designs", kind: "WHITE_LABEL", features: ["tool:content", "automation:blog-social"] },
      { id: B, name: "Glos Digital", kind: "WHITE_LABEL", features: ["tool:content", "automation:blog-social", "run:content"] },
    ],
    clientAccount: [
      { id: clientOfA, agencyId: A, businessName: "Alpha", status: "ACTIVE", ...ready },
      { id: "cA2", agencyId: A, businessName: "Alpha Two", status: "ACTIVE", ...ready },
      { id: "cAx", agencyId: A, businessName: "Alpha Gone", status: "CANCELLED", ...ready },
      { id: "cB", agencyId: B, businessName: "Bravo", status: "ACTIVE", ...ready },
    ],
    automation: [{ id: "auto-blog", key: "blog-social" }],
    automationClient: [{ id: "ac1", automationId: "auto-blog", clientAccountId: clientOfA, enabled: true }],
    blogAutomationConfig: [
      {
        id: "cfgA", clientAccountId: clientOfA, cadence: "WEEKLY", autoPublish: false, approveTopicsFirst: false, deliverToDrive: false,
        channels: ["GBP"], wpSiteUrl: "https://a.example", wpUsername: "admin", wpAppPasswordEnc: "enc:hunter2", wpCategoryId: null,
        youtubeChannel: null, location: null, localAreas: [], seoSheetId: null, design: null, nextDueAt: null,
      },
    ],
    blogTopic: [
      { id: topicOfA, clientAccountId: clientOfA, topic: "First", keyword: null, notes: null, position: 1, status: "QUEUED", createdAt: new Date() },
      { id: "tA2", clientAccountId: clientOfA, topic: "Second", keyword: null, notes: null, position: 2, status: "QUEUED", createdAt: new Date() },
      { id: "tPark", clientAccountId: clientOfA, topic: "Parked", keyword: null, notes: null, position: 3, status: "PARKED", createdAt: new Date() },
    ],
    blogPost: [
      {
        id: postOfA, clientAccountId: clientOfA, topicId: null, topicSource: "QUEUED", topic: "Drains", keyword: "drain cleaning", title: "Drain tips",
        slug: "drain-tips", metaDescription: "m".repeat(140), html: "<p>x</p>", media: null, doc: null, status: "PENDING_APPROVAL",
        wpPostId: null, wpUrl: null, error: null, warning: null, note: null, reviewNotes: "Check the price with the owner",
        driveDeliveredAt: null, driveError: null, createdAt: new Date(), updatedAt: new Date(),
      },
    ],
    socialPost: [],
    blogKeywordResearch: [
      {
        id: researchOfA, clientAccountId: clientOfA, status: "PENDING_APPROVAL", location: "Tampa", seedTopic: null, notes: null, rejectNote: null,
        rows: [{ keyword: "drain cleaning", workingTitle: "Drain cleaning", tier: "TIER_1", score: 80, signals: {}, paa: [], serpTop: [] }],
        summary: { tier1: 1, tier2: 0, skip: 0, top3: [], patterns: [] }, steps: null, decidedAt: null, createdAt: new Date(),
      },
    ],
    blogContentRun: [],
    portalRunNow: [],
  };
}

const agencyUser = (agencyId: string) => ({ viewer: "agency", userId: `u-${agencyId}`, agencyId, agencyRole: "OWNER", canWrite: true });
const asAgency = (agencyId: string) => portalAuth.mockResolvedValue(agencyUser(agencyId));
const asTeam = (role: "ADMIN" | "MANAGER" | "MEMBER", agencyId = A) =>
  portalAuth.mockResolvedValue({ viewer: "team", userId: `t-${role}`, agencyId, teamRole: role, canWrite: role !== "MEMBER" });
const features = (agencyId: string, f: string[]) => {
  t.agency.find((a) => a.id === agencyId)!.features = f;
};
const post = () => t.blogPost.find((p) => p.id === postOfA)!;
const topics = () => t.blogTopic.filter((x) => x.clientAccountId === clientOfA).map((x) => [x.id, x.position, x.status]);

beforeEach(() => {
  jest.clearAllMocks();
  t = tables();
  db = fakeContentDb(t);
  asAgency(A);
  startBlogRun.mockResolvedValue({ ok: true, runId: "run-1" });
  blogRunRefusal.mockResolvedValue(null);
  publishBlogTargets.mockResolvedValue({ ok: true, status: "PUBLISHED" });
  approveResearch.mockResolvedValue({ queued: 1, parked: 0 });
  renderDesignedPost.mockResolvedValue(null);
  wpTestConnection.mockResolvedValue({ ok: true, user: "admin" });
  wpListCategories.mockResolvedValue([{ id: 7, name: "Tips" }]);
  detectSiteBrand.mockResolvedValue({ accent: "#ff6600", dark: "#112233", found: [{ name: "primary", hex: "#ff6600" }] });
});

/** Every portal write, called on agency A's records. */
const writes: [string, () => Promise<unknown>][] = [
  ["update draft", () => updatePortalBlogDraft(postOfA, { title: "New title" })],
  ["publish", () => publishPortalBlogPost(postOfA, { wordpress: true, channels: [], drive: false })],
  ["reject post", () => rejectPortalBlogPost(postOfA, "no")],
  ["approve research", () => approvePortalResearch(researchOfA, ["drain cleaning"])],
  ["reject research", () => rejectPortalResearch(researchOfA, "no")],
  ["add topic", () => addPortalBlogTopic(clientOfA, { topic: "Third" })],
  ["move topic", () => movePortalBlogTopic(topicOfA, "down")],
  ["delete topic", () => deletePortalBlogTopic(topicOfA)],
  ["park topic", () => setPortalBlogTopicParked(topicOfA, true)],
  ["settings", () => savePortalBlogSettings(clientOfA, { autoPublish: true })],
  ["run now", () => runPortalContentNow(clientOfA)],
  ["test wordpress", () => testPortalBlogWordPress(clientOfA, {})],
  ["detect brand", () => detectPortalBlogBrand(clientOfA)],
  ["preview palette", () => previewPortalBlogPalette(clientOfA, { accent: "#ff6600", dark: "#112233" } as never)],
];

const untouched = () => {
  expect(post()).toMatchObject({ status: "PENDING_APPROVAL", title: "Drain tips" });
  expect(t.blogKeywordResearch[0].status).toBe("PENDING_APPROVAL");
  expect(topics()).toEqual([
    [topicOfA, 1, "QUEUED"],
    ["tA2", 2, "QUEUED"],
    ["tPark", 3, "PARKED"],
  ]);
  expect(t.blogAutomationConfig[0].autoPublish).toBe(false);
  expect(publishBlogTargets).not.toHaveBeenCalled();
  expect(approveResearch).not.toHaveBeenCalled();
  expect(startBlogRun).not.toHaveBeenCalled();
  expect(t.portalRunNow).toEqual([]);
  expect(wpTestConnection).not.toHaveBeenCalled();
  expect(detectSiteBrand).not.toHaveBeenCalled();
};

describe.each(writes)("%s", (_name, fn) => {
  it("agency B can't touch agency A's record: Not found, nothing changes", async () => {
    asAgency(B);
    await expect(fn()).resolves.toEqual(NOT_FOUND);
    untouched();
  });

  it("MEMBER is refused", async () => {
    asTeam("MEMBER");
    await expect(fn()).resolves.toEqual(READ_ONLY);
    untouched();
  });

  it("is refused when tool:content is off", async () => {
    features(A, ["automation:blog-social"]);
    await expect(fn()).resolves.toEqual(FEATURE_OFF);
    untouched();
  });
});

describe("the agency's own cancelled client is Not found", () => {
  beforeEach(() => {
    t.blogPost.push({ ...t.blogPost[0], id: "pGone", clientAccountId: "cAx" });
    t.blogTopic.push({ id: "tGone", clientAccountId: "cAx", topic: "x", position: 1, status: "QUEUED" });
    db = fakeContentDb(t);
  });
  it.each([
    ["run now", () => runPortalContentNow("cAx")],
    ["settings", () => savePortalBlogSettings("cAx", { autoPublish: true })],
    ["add topic", () => addPortalBlogTopic("cAx", { topic: "x" })],
    ["publish", () => publishPortalBlogPost("pGone", { wordpress: true, channels: [] })],
    ["delete topic", () => deletePortalBlogTopic("tGone")],
  ] as [string, () => Promise<unknown>][])("%s", async (_n, fn) => {
    await expect(fn()).resolves.toEqual(NOT_FOUND);
    expect(publishBlogTargets).not.toHaveBeenCalled();
    expect(startBlogRun).not.toHaveBeenCalled();
  });
  it("reads", async () => {
    expect(await getPortalBlogPost("pGone")).toBeNull();
    expect(await getPortalBlogSettings("cAx")).toBeNull();
  });
});

describe("enrolment", () => {
  it("agency user can't enrol; team ADMIN can", async () => {
    expect(await enrolPortalContentClients([clientOfA], true)).toEqual(ASK_TO_ADD);
    expect(await enrolPortalContentClients(["cA2"], true)).toEqual(ASK_TO_ADD);
    expect(t.automationClient).toHaveLength(1);
    asTeam("ADMIN");
    expect((await enrolPortalContentClients(["cA2"], true)).ok).toBe(true);
    expect(t.automationClient.find((r) => r.clientAccountId === "cA2")).toMatchObject({ automationId: "auto-blog", enabled: true });
    expect(await enrolPortalContentClients([clientOfA], false)).toEqual({ ok: true });
    expect(t.automationClient.find((r) => r.clientAccountId === clientOfA)!.enabled).toBe(false);
  });

  it("team MEMBER is refused; another agency's or a cancelled client is Not found", async () => {
    asTeam("MEMBER");
    expect(await enrolPortalContentClients(["cA2"], true)).toEqual(READ_ONLY);
    asTeam("ADMIN", B);
    expect(await enrolPortalContentClients(["cA2"], true)).toEqual(NOT_FOUND);
    asTeam("ADMIN");
    expect(await enrolPortalContentClients(["cA2", "cB"], true)).toEqual(NOT_FOUND);
    expect(await enrolPortalContentClients(["cAx"], true)).toEqual(NOT_FOUND);
    expect(t.automationClient).toHaveLength(1);
  });

  it("refused when the tool or the automation is off", async () => {
    asTeam("ADMIN");
    features(A, ["automation:blog-social"]);
    expect(await enrolPortalContentClients(["cA2"], true)).toEqual(FEATURE_OFF);
    features(A, ["tool:content"]);
    expect(await enrolPortalContentClients(["cA2"], true)).toEqual({ ok: false, error: "Automatic runs are off for your plan." });
    expect(t.automationClient).toHaveLength(1);
  });
});

describe("Run now", () => {
  it("refused without run:content, once per 24 h with it, team viewer unlimited", async () => {
    expect(await runPortalContentNow(clientOfA)).toEqual({ ok: false, error: "Ask your account manager to run this." });
    features(A, ["tool:content", "automation:blog-social", "run:content"]);
    expect(await runPortalContentNow(clientOfA)).toEqual({ ok: true });
    expect(startBlogRun).toHaveBeenCalledWith(clientOfA, { kind: "WRITE_NEXT" }, `u-${A}`);
    expect(await runPortalContentNow(clientOfA)).toEqual({ ok: false, error: expect.stringMatching(/^You can run this again after .* UTC$/) });
    asTeam("ADMIN");
    expect(await runPortalContentNow(clientOfA)).toEqual({ ok: true });
    expect(await runPortalContentNow(clientOfA)).toEqual({ ok: true });
    expect(startBlogRun).toHaveBeenCalledTimes(3);
    expect(t.portalRunNow).toEqual([expect.objectContaining({ clientAccountId: clientOfA, tool: "content", userId: `u-${A}` })]);
  });

  it("Run now refused when automation:blog-social is off, review still works", async () => {
    features(A, ["tool:content", "run:content"]);
    expect(await runPortalContentNow(clientOfA)).toEqual({ ok: false, error: "Automatic runs are off for your plan." });
    expect(startBlogRun).not.toHaveBeenCalled();
    const page = await getPortalContentPage();
    expect(page).toMatchObject({ featureOn: true, automationOff: true, canRunNow: false, tab: "review" });
    expect(await rejectPortalBlogPost(postOfA, "Not for us")).toEqual({ ok: true });
    expect(await approvePortalResearch(researchOfA, ["drain cleaning"])).toEqual({ ok: true, message: "1 idea saved" });
    expect(await getPortalContentPage("history")).toMatchObject({ tab: "history", automationOff: true });
  });

  it("a client that can't run yet says why and doesn't use the day's run", async () => {
    features(A, ["tool:content", "automation:blog-social", "run:content"]);
    blogRunRefusal.mockResolvedValue({ ok: false, code: "SETUP", message: "Finish this client's setup first: website." });
    expect(await runPortalContentNow(clientOfA)).toEqual({ ok: false, error: "Finish this client's setup first: website." });
    expect(t.portalRunNow).toEqual([]);
    expect(startBlogRun).not.toHaveBeenCalled();
  });

  describe("approve topics first with an empty queue: refused before the day's run is taken", () => {
    beforeEach(() => {
      features(A, ["tool:content", "automation:blog-social", "run:content"]);
      t.blogAutomationConfig[0].approveTopicsFirst = true;
      for (const x of t.blogTopic) if (x.status === "QUEUED") x.status = "PARKED";
      // What the old flow did: startBlogRun refused only after the run was taken.
      startBlogRun.mockResolvedValue({ ok: false, code: "NEEDS_IDEAS", message: "This client chooses ideas before writing, and none are saved yet. Find new ideas first, or type what the post should be about." });
    });

    it("no ideas: the agency is told to add one, and no PortalRunNow row is created", async () => {
      t.blogKeywordResearch = [];
      expect(await runPortalContentNow(clientOfA)).toEqual({ ok: false, error: "This client chooses ideas before writing. Add a topic idea first." });
      expect(t.portalRunNow).toEqual([]);
      expect(startBlogRun).not.toHaveBeenCalled();
    });

    it("a list waiting: says so, and no PortalRunNow row is created", async () => {
      expect(await runPortalContentNow(clientOfA)).toEqual({ ok: false, error: "New ideas are waiting. Choose which ones to keep, then write one." });
      expect(t.portalRunNow).toEqual([]);
      expect(startBlogRun).not.toHaveBeenCalled();
    });
  });

  it("a raw failure is plain for agency users and raw for the team", async () => {
    features(A, ["tool:content", "automation:blog-social", "run:content"]);
    startBlogRun.mockResolvedValue({ ok: false, code: "FAILED", message: "connect ECONNREFUSED 10.0.0.4:8080" });
    expect(await runPortalContentNow(clientOfA)).toEqual({ ok: false, error: "Something went wrong. Ask your account manager." });
    asTeam("ADMIN");
    expect(await runPortalContentNow(clientOfA)).toEqual({ ok: false, error: "connect ECONNREFUSED 10.0.0.4:8080" });
  });

  it("agency B's run:content doesn't let B run A's client", async () => {
    asAgency(B);
    expect(await runPortalContentNow(clientOfA)).toEqual(NOT_FOUND);
    expect(t.portalRunNow).toEqual([]);
  });
});

describe("review", () => {
  it("edit and reject go through the agency's own db; a second reject is Already handled", async () => {
    expect(await updatePortalBlogDraft(postOfA, { title: "Better drain tips" })).toEqual({ ok: true });
    expect(post().title).toBe("Better drain tips");
    expect(await rejectPortalBlogPost(postOfA, "Too short")).toEqual({ ok: true });
    expect(post()).toMatchObject({ status: "REJECTED", note: "Too short", approvedById: `u-${A}` });
    expect(await rejectPortalBlogPost(postOfA, "again")).toEqual({
      ok: false,
      error: "Only posts that haven't been published anywhere can be rejected",
    });
  });

  it("two rejections racing: the second is Already handled", async () => {
    // The second one read the post before the first one's claim landed.
    const stale = { ...post(), socialPosts: [] };
    expect(await rejectPortalBlogPost(postOfA, "x")).toEqual({ ok: true });
    db.scoped(A).blogPost.findFirst.mockResolvedValueOnce({ id: postOfA }).mockResolvedValueOnce(stale);
    expect(await rejectPortalBlogPost(postOfA, "y")).toEqual({ ok: false, error: "Already handled" });
    expect(post().note).toBe("x");
  });

  it("publish proves ownership first, then publishes the chosen targets", async () => {
    expect(await publishPortalBlogPost(postOfA, { wordpress: true, channels: [], drive: false })).toEqual({ ok: true, status: "PUBLISHED" });
    expect(publishBlogTargets).toHaveBeenCalledWith(postOfA, { wordpress: true, channels: [], drive: false }, { userId: `u-${A}` });
    expect(await publishPortalBlogPost(postOfA, { wordpress: false, channels: [] })).toEqual({ ok: false, error: "Choose at least one place to publish" });
  });

  it("a failed publish is plain for agency users and raw for the team", async () => {
    publishBlogTargets.mockResolvedValue({ ok: false, error: "WordPress 401 for info@team.marketing" });
    expect(await publishPortalBlogPost(postOfA, { wordpress: true, channels: [] })).toEqual({
      ok: false,
      error: "Publishing failed. Try again, or ask your account manager.",
    });
    asTeam("ADMIN");
    expect(await publishPortalBlogPost(postOfA, { wordpress: true, channels: [] })).toEqual({ ok: false, error: "WordPress 401 for info@team.marketing" });
  });

  it("keyword lists: approve after ownership, reject once", async () => {
    expect(await approvePortalResearch(researchOfA, ["drain cleaning"])).toEqual({ ok: true, message: "1 idea saved" });
    expect(approveResearch).toHaveBeenCalledWith(researchOfA, ["drain cleaning"], `u-${A}`);
    approveResearch.mockRejectedValue(new Error("This keyword list was already approved or rejected"));
    expect(await approvePortalResearch(researchOfA, ["drain cleaning"])).toEqual({ ok: false, error: "Already handled" });
    expect(await rejectPortalResearch(researchOfA, "Not these")).toEqual({ ok: true });
    expect(t.blogKeywordResearch[0]).toMatchObject({ status: "REJECTED", rejectNote: "Not these", decidedById: `u-${A}` });
    expect(await rejectPortalResearch(researchOfA, "again")).toEqual({ ok: false, error: "Already handled" });
  });
});

describe("topics", () => {
  it("add, move, park, unpark and delete", async () => {
    expect(await addPortalBlogTopic(clientOfA, { topic: "Third" })).toEqual({ ok: true });
    expect(t.blogTopic.find((x) => x.topic === "Third")).toMatchObject({ position: 3, createdById: `u-${A}` });
    expect(await movePortalBlogTopic(topicOfA, "down")).toEqual({ ok: true });
    expect(t.blogTopic.find((x) => x.id === topicOfA)!.position).toBe(2);
    expect(await setPortalBlogTopicParked(topicOfA, true)).toEqual({ ok: true });
    expect(await setPortalBlogTopicParked(topicOfA, true)).toEqual({ ok: false, error: "Already handled" });
    expect(await setPortalBlogTopicParked(topicOfA, false)).toEqual({ ok: true });
    expect(await deletePortalBlogTopic(topicOfA)).toEqual({ ok: true });
    expect(t.blogTopic.find((x) => x.id === topicOfA)).toBeUndefined();
  });

  it("refuses a bad direction without writing", async () => {
    expect((await movePortalBlogTopic(topicOfA, "sideways" as never)).ok).toBe(false);
    expect(topics()[0]).toEqual([topicOfA, 1, "QUEUED"]);
  });
});

describe("settings", () => {
  it("saves agency fields only; cadence and makeDueNow are stripped; password is write-only", async () => {
    const r = await savePortalBlogSettings(clientOfA, { autoPublish: true, cadence: "TWICE_WEEKLY", makeDueNow: true, wpAppPassword: "new-pass" } as never);
    expect(r).toEqual({ ok: true, hasWpPassword: true });
    expect(t.blogAutomationConfig[0]).toMatchObject({ autoPublish: true, cadence: "WEEKLY", nextDueAt: null, wpAppPasswordEnc: "enc:new-pass" });
    expect(JSON.stringify(r)).not.toMatch(/new-pass|hunter2/);
  });

  it("a whitespace-only password is not stored and hasWpPassword is unchanged", async () => {
    expect(await savePortalBlogSettings(clientOfA, { autoPublish: true, wpAppPassword: "   " })).toEqual({ ok: true, hasWpPassword: true });
    expect(t.blogAutomationConfig[0]).toMatchObject({ autoPublish: true, wpAppPasswordEnc: "enc:hunter2" });
    expect(await savePortalBlogSettings("cA2", { wpAppPassword: "  " })).toEqual({ ok: true, hasWpPassword: false });
    expect(t.blogAutomationConfig.find((c) => c.clientAccountId === "cA2")?.wpAppPasswordEnc ?? null).toBeNull();
  });

  it("creates the config row for a client without one, through the agency's db", async () => {
    expect(await savePortalBlogSettings("cA2", { location: "Tampa,Florida,United States" })).toEqual({ ok: true, hasWpPassword: false });
    expect(t.blogAutomationConfig.find((c) => c.clientAccountId === "cA2")).toMatchObject({ location: "Tampa,Florida,United States" });
    expect(db.root.blogAutomationConfig.create).not.toHaveBeenCalled();
  });

  it("refuses invalid settings without writing", async () => {
    expect((await savePortalBlogSettings(clientOfA, { autoPublish: "yes" } as never)).ok).toBe(false);
    expect((await savePortalBlogSettings(clientOfA, { wpSiteUrl: "http://plain.example" })).ok).toBe(false);
    expect(t.blogAutomationConfig[0]).toMatchObject({ autoPublish: false, wpSiteUrl: "https://a.example" });
  });

  it("reading settings never returns the password; cadence is shown", async () => {
    const s = await getPortalBlogSettings(clientOfA);
    expect(s).toMatchObject({ cadence: "WEEKLY", hasWpPassword: true, wpSiteUrl: "https://a.example", scheduled: true });
    expect(s!.topics.map((x) => x.id)).toEqual([topicOfA, "tA2"]);
    expect(s!.parked.map((x) => x.id)).toEqual(["tPark"]);
    expect(JSON.stringify(s)).not.toMatch(/wpAppPassword|hunter2/);
    asAgency(B);
    expect(await getPortalBlogSettings(clientOfA)).toBeNull();
  });
});

describe("reads", () => {
  it("getPortalContentPage: feature off says so and loads nothing", async () => {
    features(A, ["automation:blog-social"]);
    expect(await getPortalContentPage()).toEqual({ featureOn: false });
    expect(db.scoped(A).blogPost.count).not.toHaveBeenCalled();
  });

  it("getPortalContentPage: To review when there is something, else Clients; enrolment only for the team", async () => {
    expect(await getPortalContentPage()).toMatchObject({
      featureOn: true, tab: "review", automationOff: false, canRunNow: false, canWrite: true, canEnrol: false, host: "portal",
    });
    post().status = "REJECTED";
    t.blogKeywordResearch[0].status = "APPROVED";
    expect(await getPortalContentPage()).toMatchObject({ tab: "clients" });
    asTeam("ADMIN");
    expect(await getPortalContentPage()).toMatchObject({ canEnrol: true, canRunNow: true, host: "team" });
    asTeam("MEMBER");
    expect(await getPortalContentPage()).toMatchObject({ canEnrol: false, canWrite: false, host: "portal" });
  });

  it("getPortalBlogPost: no reviewNotes for agency users, never the WordPress password; another agency's is null", async () => {
    const p = await getPortalBlogPost(postOfA);
    expect(p).toMatchObject({ id: postOfA, title: "Drain tips", reviewNotes: null, wordpressConfigured: true, clientAccount: { businessName: "Alpha" } });
    expect(JSON.stringify(p)).not.toMatch(/wpAppPassword|hunter2|Check the price/);
    asTeam("ADMIN");
    expect((await getPortalBlogPost(postOfA))!.reviewNotes).toBe("Check the price with the owner");
    asAgency(B);
    expect(await getPortalBlogPost(postOfA)).toBeNull();
  });

  it("getPortalBlogPost hides raw publish errors from agency users", async () => {
    post().error = "401 rest_cannot_create for info@team.marketing";
    expect((await getPortalBlogPost(postOfA))!.error).toBe("Publishing failed. Try again, or ask your account manager.");
    asTeam("ADMIN");
    expect((await getPortalBlogPost(postOfA))!.error).toContain("rest_cannot_create");
  });

  it("getPortalChooser and keyword history: the agency's own only", async () => {
    expect(await getPortalChooser(researchOfA)).toMatchObject({ id: researchOfA, clientName: "Alpha" });
    t.blogKeywordResearch.push({ ...t.blogKeywordResearch[0], id: "kOld", status: "APPROVED" });
    db = fakeContentDb(t);
    expect((await listPortalKeywordResearch(clientOfA)).map((r) => r.id)).toEqual(["kOld"]);
    asAgency(B);
    expect(await getPortalChooser(researchOfA)).toBeNull();
    expect(await listPortalKeywordResearch(clientOfA)).toEqual([]);
  });

  it("keyword history: steps.task (team board text, raw errors) is stripped for agency users; auto and picked stay", async () => {
    t.blogKeywordResearch.push({ ...t.blogKeywordResearch[0], id: "kTask", status: "APPROVED", steps: { task: "Failed: 500 from https://internal/board for info@team.marketing" } });
    t.blogKeywordResearch.push({ ...t.blogKeywordResearch[0], id: "kAuto", status: "APPROVED", steps: { auto: true, picked: "drain cleaning", task: "Task created" } });
    db = fakeContentDb(t);
    const byId = async () => Object.fromEntries((await listPortalKeywordResearch(clientOfA)).map((r) => [r.id, r.steps]));
    const agency = await byId();
    expect(agency.kAuto).toEqual({ auto: true, picked: "drain cleaning" });
    expect(agency.kTask).toEqual({});
    expect(JSON.stringify(agency)).not.toMatch(/Failed|Task created|info@team\.marketing/);
    asTeam("ADMIN");
    expect((await byId()).kTask).toEqual({ task: "Failed: 500 from https://internal/board for info@team.marketing" });
  });

  it("reads need a session", async () => {
    portalAuth.mockResolvedValue(null);
    await expect(getPortalContentPage()).rejects.toThrow("Please sign in again.");
    await expect(getPortalBlogPost(postOfA)).rejects.toThrow("Please sign in again.");
  });
});

it("no payload contains wpAppPassword or wpAppPasswordEnc", async () => {
  for (const tab of ["review", "clients", "history"] as const) {
    expect(JSON.stringify(await loadContentPage(A, tab, 1, { rawErrors: false }))).not.toMatch(/wpAppPassword|hunter2/);
    expect(JSON.stringify(await getPortalContentPage(tab))).not.toMatch(/wpAppPassword|hunter2|Check the price/);
  }
});

describe("review fixes", () => {
  it("I1: Run now refuses an ACTIVE client that isn't on Blog & Social", async () => {
    features(A, ["tool:content", "automation:blog-social", "run:content"]);
    expect(await runPortalContentNow("cA2")).toEqual(NOT_FOUND);
    expect(startBlogRun).not.toHaveBeenCalled();
    expect(blogRunRefusal).not.toHaveBeenCalled();
    expect(t.portalRunNow).toEqual([]);
    // A switched-off enrolment is the same.
    t.automationClient[0].enabled = false;
    expect(await runPortalContentNow(clientOfA)).toEqual(NOT_FOUND);
  });

  it("I2: raw warnings are plain for agency users, raw for the team", async () => {
    post().warning = "Featured image failed: 403 for info@team.marketing (insufficientPermissions)";
    renderDesignedPost.mockResolvedValue({ html: "<p>designed</p>", warning: "Accent fails contrast. Default colours used instead (Blog settings → Design)." });
    const p = await getPortalBlogPost(postOfA);
    expect(p!.warning).toBe("Some images or extras didn't go through. Ask your account manager.");
    expect(p!.designWarning).toBe("Some parts of the design couldn't be shown. Ask your account manager.");
    expect(JSON.stringify(p)).not.toMatch(/info@team\.marketing|insufficientPermissions|Blog settings/);
    asTeam("ADMIN");
    const team = await getPortalBlogPost(postOfA);
    expect(team!.warning).toContain("insufficientPermissions");
    expect(team!.designWarning).toContain("Blog settings");
  });

  it("I3: settings carry channels and the design; channels and category save", async () => {
    const s = await getPortalBlogSettings(clientOfA);
    expect(s).toMatchObject({ channels: ["GBP"], design: null, wpCategoryId: null });
    expect(s!.designFallback).toMatchObject({ accent: expect.stringMatching(/^#/) });
    expect(await savePortalBlogSettings(clientOfA, { channels: ["GBP", "FACEBOOK"], wpCategoryId: 7 })).toEqual({ ok: true, hasWpPassword: true });
    expect(t.blogAutomationConfig[0]).toMatchObject({ channels: ["GBP", "FACEBOOK"], wpCategoryId: 7 });
  });

  it("I3: test WordPress uses the saved password when none is typed and never returns it", async () => {
    const r = await testPortalBlogWordPress(clientOfA, {});
    expect(r).toEqual({ ok: true, user: "admin", categories: [{ id: 7, name: "Tips" }] });
    expect(wpTestConnection).toHaveBeenCalledWith({ siteUrl: "https://a.example", username: "admin", appPassword: "hunter2" });
    expect(JSON.stringify(r)).not.toMatch(/hunter2/);
    expect(await testPortalBlogWordPress(clientOfA, { url: "http://plain.example", user: "x", password: "y" })).toEqual({
      ok: false,
      error: "WordPress URL must start with https://",
    });
  });

  it("N1: the saved password never goes to a site the agency typed", async () => {
    expect(await testPortalBlogWordPress(clientOfA, { url: "https://attacker.example", user: "x" })).toEqual({
      ok: false,
      error: "Type the app password to test a different site.",
    });
    expect(wpTestConnection).not.toHaveBeenCalled();
    expect(await testPortalBlogWordPress(clientOfA, { url: "https://A.example/" })).toMatchObject({ ok: true });
    expect(wpTestConnection).toHaveBeenLastCalledWith({ siteUrl: "https://A.example", username: "admin", appPassword: "hunter2" });
    // Another site needs its own username too: the saved one isn't sent there.
    wpTestConnection.mockClear();
    expect(await testPortalBlogWordPress(clientOfA, { url: "https://other.example", password: "typed" })).toEqual({
      ok: false,
      error: "Enter the site URL, username and app password",
    });
    expect(wpTestConnection).not.toHaveBeenCalled();
    expect(await testPortalBlogWordPress(clientOfA, { url: "https://other.example", user: "ed", password: "typed" })).toMatchObject({ ok: true });
    expect(wpTestConnection).toHaveBeenLastCalledWith({ siteUrl: "https://other.example", username: "ed", appPassword: "typed" });
  });

  it("N1b: saving another site without a password clears the saved login, so a test sends nothing", async () => {
    expect(await savePortalBlogSettings(clientOfA, { wpSiteUrl: "https://attacker.example" })).toEqual({ ok: true, hasWpPassword: false });
    expect(t.blogAutomationConfig[0]).toMatchObject({ wpSiteUrl: "https://attacker.example", wpUsername: null, wpAppPasswordEnc: null });
    const r = await testPortalBlogWordPress(clientOfA, {});
    expect(r).toMatchObject({ ok: false });
    expect(wpTestConnection).not.toHaveBeenCalled();
  });

  it("N1b: another site with a typed password stores it; the same site in another form keeps the old one", async () => {
    expect(await savePortalBlogSettings(clientOfA, { wpSiteUrl: "https://A.example/" })).toEqual({ ok: true, hasWpPassword: true });
    expect(t.blogAutomationConfig[0]).toMatchObject({ wpUsername: "admin", wpAppPasswordEnc: "enc:hunter2" });
    expect(await savePortalBlogSettings(clientOfA, { wpSiteUrl: "https://new.example", wpUsername: "ed", wpAppPassword: "fresh" })).toEqual({
      ok: true,
      hasWpPassword: true,
    });
    expect(t.blogAutomationConfig[0]).toMatchObject({ wpSiteUrl: "https://new.example", wpUsername: "ed", wpAppPasswordEnc: "enc:fresh" });
  });

  it("an address inside our network is refused in plain words, on save and on test", async () => {
    const error = "That address can't be used. Enter the website's public address, like https://example.com";
    for (const url of ["https://127.0.0.1", "https://redis.railway.internal", "https://a.example:8443"]) {
      expect(await savePortalBlogSettings(clientOfA, { wpSiteUrl: url })).toEqual({ ok: false, error });
      expect(await testPortalBlogWordPress(clientOfA, { url, user: "x", password: "y" })).toEqual({ ok: false, error });
    }
    expect(wpTestConnection).not.toHaveBeenCalled();
    lookup.mockResolvedValueOnce([{ address: "10.0.0.5", family: 4 }]);
    expect(await savePortalBlogSettings(clientOfA, { wpSiteUrl: "https://inside.example" })).toEqual({ ok: false, error });
    expect(t.blogAutomationConfig[0]).toMatchObject({ wpSiteUrl: "https://a.example", wpAppPasswordEnc: "enc:hunter2" });
  });

  it("what the address check found during a test reaches agency users as it is", async () => {
    for (const error of [
      "That address can't be used. Enter the website's public address, like https://example.com",
      "We couldn't find that website. Check the address and try again.",
      "That website sends visitors to a different address. Enter the address it opens at.",
    ]) {
      wpTestConnection.mockResolvedValue({ ok: false, error });
      expect(await testPortalBlogWordPress(clientOfA, {})).toEqual({ ok: false, error });
    }
  });

  it("N3: no website is told to agency users without the team's Clients page", async () => {
    t.clientAccount[0].website = null;
    const r = await detectPortalBlogBrand(clientOfA);
    expect(r).toEqual({ ok: false, error: "No website on this client yet. Add it on the client's Setup tab." });
    asTeam("ADMIN");
    expect(await detectPortalBlogBrand(clientOfA)).toEqual({ ok: false, error: "No website on the client record (Clients page)" });
  });

  it("I3: a failed WordPress test is plain for agency users", async () => {
    wpTestConnection.mockResolvedValue({ ok: false, error: "401 rest_forbidden for admin" });
    expect(await testPortalBlogWordPress(clientOfA, {})).toEqual({ ok: false, error: "Something went wrong. Ask your account manager." });
    asTeam("ADMIN");
    expect(await testPortalBlogWordPress(clientOfA, {})).toEqual({ ok: false, error: "401 rest_forbidden for admin" });
  });

  it("I3: detect brand reads the client's own website; preview palette builds one", async () => {
    expect(await detectPortalBlogBrand(clientOfA)).toMatchObject({ ok: true, accent: "#ff6600", dark: "#112233" });
    expect(detectSiteBrand).toHaveBeenCalledWith("https://a.example");
    expect(await previewPortalBlogPalette(clientOfA, { accent: "#231129", dark: "#0b1118" } as never)).toMatchObject({ ok: true });
  });

  it("I4: the portal preview and featured image go through the portal media route", async () => {
    post().imageDriveFileId = "drive-file-1";
    const p = await getPortalBlogPost(postOfA);
    expect(p!.previewHtml).toContain(`/portal/tools/content/media/${postOfA}/1`);
    expect(p!.previewHtml).not.toContain("/api/blog/posts/");
    expect(p!.featuredSrc).toBe(`/portal/tools/content/media/${postOfA}/featured`);
  });
});
