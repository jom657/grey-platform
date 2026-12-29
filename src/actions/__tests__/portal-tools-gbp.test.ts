import { fakeGbpDb, type FakeTables } from "@/lib/tool-pages/__tests__/fake-gbp-db";

let db: ReturnType<typeof fakeGbpDb>;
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
const isGbpConfigured = jest.fn();
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: (...a: unknown[]) => isGbpConfigured(...a), isGbpSetUp: () => true }));
jest.mock("@/lib/platform/client-login", () => ({
  checkClientLogins: jest.fn(async (ids: string[]) => new Map(ids.map((id) => [id, { ok: true, kind: "AGENCY" }]))),
}));
jest.mock("@/lib/agencies/google", () => ({ locationUsableByClient: jest.fn(async () => true) }));
const createLocalPost = jest.fn();
const replyToReview = jest.fn();
jest.mock("@/lib/gbp/api", () => ({
  createLocalPost: (...a: unknown[]) => createLocalPost(...a),
  replyToReview: (...a: unknown[]) => replyToReview(...a),
  deleteReply: jest.fn(),
}));
const generate = jest.fn();
jest.mock("@/lib/gbp/content", () => ({ getPostProvider: () => ({ generate: (...a: unknown[]) => generate(...a) }) }));
jest.mock("@/lib/gbp/media", () => ({ pickPostImage: jest.fn(async () => null) }));
jest.mock("@/lib/gbp/reply-drafter", () => ({ draftReviewReply: jest.fn() }));
const collectLearnExamples = jest.fn();
jest.mock("@/lib/gbp/voice-examples", () => ({
  LEARN_MIN: 3,
  pickVoiceExamples: jest.fn(async () => []),
  collectLearnExamples: (...a: unknown[]) => collectLearnExamples(...a),
}));
const learnVoice = jest.fn();
jest.mock("@/lib/gbp/voice-learner", () => ({ learnVoice: (...a: unknown[]) => learnVoice(...a) }));
const syncGbpReviewsForClient = jest.fn();
jest.mock("@/lib/gbp/sync", () => ({ syncGbpReviewsForClient: (...a: unknown[]) => syncGbpReviewsForClient(...a) }));
const externalIdsByClient = jest.fn();
jest.mock("@/lib/platform/data-source-ids", () => ({ externalIdsByClient: (...a: unknown[]) => externalIdsByClient(...a) }));

import {
  addPortalGbpClients,
  approvePortalGbpPost,
  discardPortalGbpPost,
  discardPortalGbpReply,
  editPortalGbpPost,
  getPortalGbpPage,
  getPortalGbpSettings,
  learnPortalGbpVoice,
  postPortalGbpReply,
  regeneratePortalGbpPost,
  runPortalGbpNow,
  savePortalGbpSettings,
} from "../portal-tools/gbp";
import { loadGbpPage } from "@/lib/tool-pages/gbp";

const A = "agA";
const B = "agB";
const clientOfA = "cA";
const postOfA = "pA";
const reviewOfA = "revA";
const NOT_FOUND = { ok: false, error: "Not found" };
const READ_ONLY = { ok: false, error: "Only admins and managers can change this" };
const FEATURE_OFF = { ok: false, error: "Business Profile isn't turned on for your agency." };

let t: FakeTables;
function tables(): FakeTables {
  const agA = { id: A, name: "Agency Designs", kind: "WHITE_LABEL", features: ["tool:gbp"] };
  const agB = { id: B, name: "Glos Digital", kind: "WHITE_LABEL", features: ["tool:gbp", "run:gbp"] };
  return {
    agency: [agA, agB],
    clientAccount: [
      { id: clientOfA, agencyId: A, businessName: "Alpha", status: "ACTIVE", aiContext: null, agency: agA },
      { id: "cA2", agencyId: A, businessName: "Alpha Two", status: "ACTIVE", aiContext: null, agency: agA },
      { id: "cAx", agencyId: A, businessName: "Alpha Gone", status: "CANCELLED", aiContext: null, agency: agA },
      { id: "cB", agencyId: B, businessName: "Bravo", status: "ACTIVE", aiContext: null, agency: agB },
    ],
    gbpAutomationConfig: [
      { clientAccountId: clientOfA, enabled: true, signature: null, postDriveFolderId: "folder-1", postContentStrategy: "PROFILE_ANGLES", replyMode: "MANUAL", autoPostMinStars: 4, postsEnabled: false, postAutoPublish: false, nextPostAt: null },
      { clientAccountId: "cA2", enabled: false, signature: null, postDriveFolderId: null, postContentStrategy: "PROFILE_ANGLES", replyMode: "MANUAL", autoPostMinStars: 4, postsEnabled: false, postAutoPublish: false, nextPostAt: null },
    ],
    gbpPost: [
      { id: postOfA, clientAccountId: clientOfA, locationName: "locations/1", status: "QUEUED", body: "Hello", imageUrl: "https://img/a.jpg", ctaType: null, ctaUrl: null, createdAt: new Date(), updatedAt: new Date(), publishedAt: null, error: null },
      { id: "pFail", clientAccountId: clientOfA, locationName: "locations/1", status: "FAILED", body: "Nope", imageUrl: null, createdAt: new Date(), updatedAt: new Date(), publishedAt: null, error: "Permission denied for info@team.marketing" },
    ],
    gbpReviewRecord: [
      { id: "rA", reviewId: reviewOfA, clientAccountId: clientOfA, locationName: "locations/1", reviewer: "Sam", starRating: 5, comment: "Great", replyState: "DRAFTED", draftText: "Thanks", draftedAt: new Date(), createdAt: new Date() },
    ],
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
const savedPatch = () => db.scoped(A).gbpAutomationConfig.update.mock.calls.at(-1)?.[0].data;

beforeEach(() => {
  jest.clearAllMocks();
  t = tables();
  db = fakeGbpDb(t);
  asAgency(A);
  isGbpConfigured.mockResolvedValue(true);
  createLocalPost.mockResolvedValue("accounts/1/locations/1/localPosts/9");
  replyToReview.mockResolvedValue(undefined);
  syncGbpReviewsForClient.mockResolvedValue({ synced: 2, created: 1 });
  externalIdsByClient.mockImplementation(async (_s: string, where: { id: { in: string[] } }) =>
    where.id.in.map((id) => ({ clientAccountId: id, agencyId: A, ids: [`loc-${id}`] })),
  );
});

/** Every portal write, called on agency A's records. */
const writes: [string, () => Promise<unknown>][] = [
  ["approve", () => approvePortalGbpPost(postOfA)],
  ["edit", () => editPortalGbpPost(postOfA, { body: "x" })],
  ["discard post", () => discardPortalGbpPost(postOfA)],
  ["regenerate", () => regeneratePortalGbpPost(postOfA)],
  ["post reply", () => postPortalGbpReply(reviewOfA, "Thanks!")],
  ["discard reply", () => discardPortalGbpReply(reviewOfA)],
  ["settings", () => savePortalGbpSettings(clientOfA, { enabled: false })],
  ["learn voice", () => learnPortalGbpVoice(clientOfA)],
  ["add clients", () => addPortalGbpClients(["cA2"])],
  ["run now", () => runPortalGbpNow(clientOfA)],
];

const untouched = () => {
  expect(t.gbpPost.find((p) => p.id === postOfA)).toMatchObject({ status: "QUEUED", body: "Hello" });
  expect(t.gbpReviewRecord[0]).toMatchObject({ replyState: "DRAFTED", draftText: "Thanks" });
  expect(t.gbpAutomationConfig.map((c) => c.enabled)).toEqual([true, false]);
  expect(createLocalPost).not.toHaveBeenCalled();
  expect(replyToReview).not.toHaveBeenCalled();
  expect(syncGbpReviewsForClient).not.toHaveBeenCalled();
  expect(learnVoice).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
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

  it("is refused when tool:gbp is off", async () => {
    features(A, []);
    await expect(fn()).resolves.toEqual(FEATURE_OFF);
    untouched();
  });
});

it("agency B can't approve agency A's post", async () => {
  asAgency(B);
  expect(await approvePortalGbpPost(postOfA)).toEqual({ ok: false, error: "Not found" });
});

it("MEMBER is refused", async () => {
  asTeam("MEMBER");
  expect(await approvePortalGbpPost(postOfA)).toEqual({ ok: false, error: "Only admins and managers can change this" });
});

it("refuses every action when tool:gbp is off", async () => {
  features(A, []);
  for (const r of await Promise.all([approvePortalGbpPost(postOfA), savePortalGbpSettings(clientOfA, { enabled: true }), runPortalGbpNow(clientOfA)])) {
    expect(r.ok).toBe(false);
  }
  expect(createLocalPost).not.toHaveBeenCalled();
  expect(syncGbpReviewsForClient).not.toHaveBeenCalled();
});

it("ignores team-only fields", async () => {
  expect(await savePortalGbpSettings(clientOfA, { signature: "— Team", postDriveFolderId: "x" } as never)).toEqual({ ok: true });
  expect(savedPatch()).toEqual({ signature: "— Team" });
  expect(t.gbpAutomationConfig[0].postDriveFolderId).toBe("folder-1");
});

it("Discord alerts are platform plumbing: a portal save with notifyDiscord changes nothing", async () => {
  t.gbpAutomationConfig[0].notifyDiscord = false;
  expect(await savePortalGbpSettings(clientOfA, { notifyDiscord: true, signature: "— A" } as never)).toEqual({ ok: true });
  expect(savedPatch()).toEqual({ signature: "— A" });
  expect(t.gbpAutomationConfig[0].notifyDiscord).toBe(false);
});

describe("the agency's own cancelled client is Not found", () => {
  const cancelled = "cAx";
  beforeEach(() => {
    features(A, ["tool:gbp", "run:gbp"]);
    t.gbpAutomationConfig.push({ clientAccountId: cancelled, enabled: true, signature: null, postDriveFolderId: null });
    collectLearnExamples.mockResolvedValue([{}, {}, {}]);
    learnVoice.mockResolvedValue({ signature: null, rules: "x" });
  });

  it.each([
    ["run now", () => runPortalGbpNow(cancelled)],
    ["save settings", () => savePortalGbpSettings(cancelled, { signature: "x" })],
    ["learn voice", () => learnPortalGbpVoice(cancelled)],
  ] as [string, () => Promise<unknown>][])("%s", async (_n, fn) => {
    await expect(fn()).resolves.toEqual(NOT_FOUND);
    expect(syncGbpReviewsForClient).not.toHaveBeenCalled();
    expect(learnVoice).not.toHaveBeenCalled();
    expect(db.scoped(A).gbpAutomationConfig.update).not.toHaveBeenCalled();
    expect(t.portalRunNow).toEqual([]);
  });

  it("settings read", async () => {
    expect(await getPortalGbpSettings(cancelled)).toBeNull();
  });
});

it("refuses invalid settings without writing", async () => {
  const r = await savePortalGbpSettings(clientOfA, { autoPostMinStars: 9 } as never);
  expect(r.ok).toBe(false);
  expect(db.scoped(A).gbpAutomationConfig.update).not.toHaveBeenCalled();
});

it("Run now: refused without run:gbp, allowed once per 24 h with it, team viewer unlimited", async () => {
  expect(await runPortalGbpNow(clientOfA)).toEqual({ ok: false, error: "Ask your account manager to run this." });
  features(A, ["tool:gbp", "run:gbp"]);
  expect((await runPortalGbpNow(clientOfA)).ok).toBe(true);
  const again = await runPortalGbpNow(clientOfA);
  expect(again.ok).toBe(false);
  expect(again).toEqual({ ok: false, error: expect.stringMatching(/^You can run this again after .* UTC$/) });
  asTeam("ADMIN");
  expect((await runPortalGbpNow(clientOfA)).ok).toBe(true);
  expect((await runPortalGbpNow(clientOfA)).ok).toBe(true);
  expect(syncGbpReviewsForClient).toHaveBeenCalledTimes(3);
  expect(syncGbpReviewsForClient).toHaveBeenCalledWith(clientOfA);
  // Only the agency run was logged.
  expect(t.portalRunNow).toEqual([expect.objectContaining({ clientAccountId: clientOfA, tool: "gbp", userId: `u-${A}` })]);
});

it("agency B's run:gbp doesn't let B run A's client", async () => {
  asAgency(B);
  expect(await runPortalGbpNow(clientOfA)).toEqual({ ok: false, error: "Not found" });
  expect(syncGbpReviewsForClient).not.toHaveBeenCalled();
  expect(t.portalRunNow).toEqual([]);
});

it("Run now on a client whose login isn't working says so and doesn't use the day's run", async () => {
  features(A, ["tool:gbp", "run:gbp"]);
  isGbpConfigured.mockResolvedValue(false);
  expect(await runPortalGbpNow(clientOfA)).toEqual({ ok: false, error: "Business Profile isn't set up for this client yet." });
  expect(t.portalRunNow).toEqual([]);
});

it("two approvals of the same post: second is Already handled", async () => {
  let release!: () => void;
  createLocalPost.mockImplementation(() => new Promise((res) => { release = () => res("accounts/1/locations/1/localPosts/9"); }));
  const first = approvePortalGbpPost(postOfA);
  // Let the first approval claim the post before the second one starts.
  await new Promise((r) => setTimeout(r, 0));
  const second = await approvePortalGbpPost(postOfA);
  release();
  expect(await first).toEqual({ ok: true });
  expect(second).toEqual({ ok: false, error: "Already handled" });
  expect(createLocalPost).toHaveBeenCalledTimes(1);
  expect(t.gbpPost.find((p) => p.id === postOfA)).toMatchObject({ status: "PUBLISHED", publishedByUserId: `u-${A}` });
});

it("a failed publish shows the plain message to agency users and the raw one to the team", async () => {
  createLocalPost.mockRejectedValue(new Error("403 PERMISSION_DENIED for info@team.marketing"));
  expect(await approvePortalGbpPost(postOfA)).toEqual({ ok: false, error: "Publishing failed. Try again, or ask your account manager." });
  expect(t.gbpPost.find((p) => p.id === postOfA)!.status).toBe("QUEUED");
  asTeam("ADMIN");
  expect(await approvePortalGbpPost(postOfA)).toEqual({ ok: false, error: "403 PERMISSION_DENIED for info@team.marketing" });
});

it("edit, discard and regenerate go through the agency's own db", async () => {
  expect(await editPortalGbpPost(postOfA, { body: "Edited", ctaUrl: "https://acme.com" })).toEqual({ ok: true });
  expect(t.gbpPost[0]).toMatchObject({ body: "Edited", ctaUrl: "https://acme.com" });
  generate.mockResolvedValue({ body: "Fresh copy", angle: "Seasonal" });
  expect(await regeneratePortalGbpPost(postOfA)).toEqual({ ok: true });
  expect(t.gbpPost[0]).toMatchObject({ body: "Fresh copy", status: "QUEUED" });
  expect(await discardPortalGbpPost(postOfA)).toEqual({ ok: true });
  expect(t.gbpPost[0].status).toBe("DISCARDED");
});

it("editing or regenerating a PUBLISHED post is Already handled, even if it is published during the LLM call", async () => {
  t.gbpPost[0].status = "PUBLISHED";
  expect(await editPortalGbpPost(postOfA, { body: "Edited" })).toEqual({ ok: false, error: "Already handled" });
  expect(await regeneratePortalGbpPost(postOfA)).toEqual({ ok: false, error: "Already handled" });
  expect(await discardPortalGbpPost(postOfA)).toEqual({ ok: false, error: "Already handled" });
  expect(t.gbpPost[0]).toMatchObject({ body: "Hello", status: "PUBLISHED" });
  t.gbpPost[0].status = "QUEUED";
  generate.mockImplementation(async () => {
    t.gbpPost[0].status = "PUBLISHED"; // someone approves while the copy is written
    return { body: "Fresh copy", angle: "Seasonal" };
  });
  expect(await regeneratePortalGbpPost(postOfA)).toEqual({ ok: false, error: "Already handled" });
  expect(t.gbpPost[0]).toMatchObject({ body: "Hello", status: "PUBLISHED" });
});

it("edit refuses a bad link", async () => {
  const r = await editPortalGbpPost(postOfA, { ctaUrl: "not a link" });
  expect(r.ok).toBe(false);
  expect(t.gbpPost[0].ctaUrl).toBeNull();
});

it("posts and discards replies; a second discard is Already handled", async () => {
  expect(await postPortalGbpReply(reviewOfA, "  Thank you!  ")).toEqual({ ok: true });
  expect(replyToReview).toHaveBeenCalledWith("locations/1", reviewOfA, "Thank you!");
  expect(t.gbpReviewRecord[0]).toMatchObject({ replyState: "POSTED", postedByUserId: `u-${A}` });
  t.gbpReviewRecord[0].replyState = "DRAFTED";
  expect(await discardPortalGbpReply(reviewOfA)).toEqual({ ok: true });
  expect(await discardPortalGbpReply(reviewOfA)).toEqual({ ok: false, error: "Already handled" });
});

it("an empty reply is refused before anything is sent", async () => {
  expect(await postPortalGbpReply(reviewOfA, "   ")).toEqual({ ok: false, error: "Write a reply first." });
  expect(replyToReview).not.toHaveBeenCalled();
});

it("add clients enables existing configs and creates missing ones, only for the agency's ACTIVE clients", async () => {
  t.clientAccount.push({ id: "cA3", agencyId: A, businessName: "Alpha Three", status: "ACTIVE", agency: t.agency[0] });
  expect(await addPortalGbpClients(["cA2", "cA3"])).toEqual({ ok: true });
  expect(t.gbpAutomationConfig.find((c) => c.clientAccountId === "cA2")!.enabled).toBe(true);
  expect(t.gbpAutomationConfig.find((c) => c.clientAccountId === "cA3")).toMatchObject({ enabled: true });
  // A cancelled client or another agency's client in the list: Not found, nothing changes.
  expect(await addPortalGbpClients(["cAx"])).toEqual(NOT_FOUND);
  expect(await addPortalGbpClients(["cA2", "cB"])).toEqual(NOT_FOUND);
  expect(t.gbpAutomationConfig.find((c) => c.clientAccountId === "cB")).toBeUndefined();
  expect(await addPortalGbpClients([])).toEqual({ ok: false, error: "Pick at least one client." });
});

it("learn voice returns the learned fields after proving ownership", async () => {
  collectLearnExamples.mockResolvedValue([{}, {}, {}]);
  learnVoice.mockResolvedValue({ signature: "— Alpha", rules: "Be kind." });
  expect(await learnPortalGbpVoice(clientOfA)).toEqual({ signature: "— Alpha", replyInstructions: "Be kind.", sampleSize: 3 });
  expect(collectLearnExamples).toHaveBeenCalledWith(clientOfA);
});

describe("reads", () => {
  it("getPortalGbpPage: feature off says so and loads nothing", async () => {
    features(A, []);
    expect(await getPortalGbpPage()).toEqual({ featureOn: false });
    expect(db.scoped(A).gbpPost.count).not.toHaveBeenCalled();
  });

  it("getPortalGbpPage: defaults to To review when there is something to review, else Clients", async () => {
    const r = await getPortalGbpPage();
    expect(r).toMatchObject({ featureOn: true, tab: "review", canRunNow: false, canWrite: true, host: "portal" });
    t.gbpPost[0].status = "DISCARDED";
    t.gbpReviewRecord[0].replyState = "NONE";
    expect(await getPortalGbpPage()).toMatchObject({ tab: "clients" });
    expect(await getPortalGbpPage("history", "abc")).toMatchObject({ tab: "history" });
  });

  it("getPortalGbpPage: a team viewer gets raw errors, may run now, and the team host when it may write", async () => {
    asTeam("ADMIN");
    const r = await getPortalGbpPage("history");
    if (!r.featureOn) throw new Error("expected on");
    expect(r).toMatchObject({ canRunNow: true, host: "team" });
    expect(r.data.history!.items[0].error).toBe("Permission denied for info@team.marketing");
    asTeam("MEMBER");
    expect(await getPortalGbpPage("history")).toMatchObject({ canWrite: false, host: "portal" });
  });

  it("getPortalGbpSettings: agency users get no team-only fields (used images, Discord)", async () => {
    Object.assign(t.gbpAutomationConfig[0], { postUsedImageFileIds: ["drive-img-1"], notifyDiscord: true });
    const s = await getPortalGbpSettings(clientOfA);
    expect(s).toMatchObject({ postDriveFolderId: null, postUsedImageFileIds: null, notifyDiscord: false });
    expect(JSON.stringify(s)).not.toMatch(/drive-img-1|folder-1/);
    asTeam("ADMIN");
    expect(await getPortalGbpSettings(clientOfA)).toMatchObject({ postUsedImageFileIds: ["drive-img-1"], notifyDiscord: true });
  });

  it("getPortalGbpSettings: the agency's own client only, Drive folder hidden from agency users", async () => {
    expect(await getPortalGbpSettings(clientOfA)).toMatchObject({ clientAccountId: clientOfA, postDriveFolderId: null });
    asTeam("ADMIN");
    expect(await getPortalGbpSettings(clientOfA)).toMatchObject({ postDriveFolderId: "folder-1" });
    asAgency(B);
    expect(await getPortalGbpSettings(clientOfA)).toBeNull();
  });

  it("getPortalGbpSettings: a client without saved settings opens with everything off, and nothing is stored", async () => {
    t.gbpAutomationConfig = t.gbpAutomationConfig.filter((c) => c.clientAccountId !== clientOfA);
    const before = t.gbpAutomationConfig.length;
    expect(await getPortalGbpSettings(clientOfA)).toMatchObject({
      clientAccountId: clientOfA, enabled: false, monitorEnabled: false, replyMode: "MANUAL", postsEnabled: false, postAutoPublish: false,
    });
    expect(t.gbpAutomationConfig).toHaveLength(before);
    asAgency(B);
    expect(await getPortalGbpSettings(clientOfA)).toBeNull();
  });

  it("reads need a session", async () => {
    portalAuth.mockResolvedValue(null);
    await expect(getPortalGbpPage()).rejects.toThrow("Please sign in again.");
    await expect(getPortalGbpSettings(clientOfA)).rejects.toThrow("Please sign in again.");
  });
});

it("no payload contains the grey account address", async () => {
  expect(JSON.stringify(await loadGbpPage(A, "clients", 1, { rawErrors: false }))).not.toContain("info@team.marketing");
  expect(JSON.stringify(await loadGbpPage(A, "history", 1, { rawErrors: false }))).not.toContain("info@team.marketing");
  expect(JSON.stringify(await getPortalGbpPage("history"))).not.toContain("info@team.marketing");
});
