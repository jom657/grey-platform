import { fakeLsaDb, type LsaTables } from "@/lib/tool-pages/__tests__/fake-lsa-db";

let db: ReturnType<typeof fakeLsaDb>;
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  get default() {
    return db.root;
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => db.scoped(id) }));
jest.mock("@/lib/platform/data-source-ids", () => ({
  externalIdRow: (...a: [string, string]) => db.externalIdRow(...a),
  externalIdsByClient: (...a: [string, Record<string, unknown>]) => db.externalIdsByClient(...a),
}));
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const checkClientLogins = jest.fn();
jest.mock("@/lib/platform/client-login", () => ({ checkClientLogins: (...a: unknown[]) => checkClientLogins(...a) }));
const appendLeadConversation = jest.fn();
const provideLeadFeedback = jest.fn();
jest.mock("@/lib/lsa/ads-api", () => ({
  appendLeadConversation: (...a: unknown[]) => appendLeadConversation(...a),
  provideLeadFeedback: (...a: unknown[]) => provideLeadFeedback(...a),
  leadResourceName: (c: string, l: string) => `customers/${c}/localServicesLeads/${l}`,
}));
const syncClientLeads = jest.fn();
jest.mock("@/lib/lsa/sync", () => ({ syncClientLeads: (...a: unknown[]) => syncClientLeads(...a) }));
const analyzeLeadsForCustomer = jest.fn();
jest.mock("@/lib/lsa/auto-rate-run", () => ({ analyzeLeadsForCustomer: (...a: unknown[]) => analyzeLeadsForCustomer(...a) }));

import {
  addPortalLsaClients,
  dismissPortalLsaProposal,
  getPortalLsaAccount,
  getPortalLsaLead,
  getPortalLsaLeadThread,
  getPortalLsaPage,
  getPortalLsaSettings,
  listPortalLsaLeads,
  markPortalLsaRead,
  runPortalLsaNow,
  savePortalLsaSettings,
  sendPortalLsaReply,
  setPortalLsaLeadStatus,
  submitPortalLsaFeedback,
  submitPortalLsaProposal,
} from "../portal-tools/lsa";

const A = "agA";
const B = "agB";
const custA = "1111111111";
const custA2 = "1111111112";
const custB = "4444444444";
const leadOfA = "LA";
const leadOfB = "LB";
const NOT_FOUND = { ok: false, error: "Not found" };
const READ_ONLY = { ok: false, error: "Only admins and managers can change this" };
const FEATURE_OFF = { ok: false, error: "Local Services Ads isn't turned on for your agency." };

let t: LsaTables;
function tables(): LsaTables {
  return {
    agency: [
      { id: A, name: "Agency Designs", kind: "WHITE_LABEL", features: ["tool:lsa"] },
      { id: B, name: "Glos Digital", kind: "WHITE_LABEL", features: ["tool:lsa", "run:lsa"] },
    ],
    clientAccount: [
      { id: "cA", agencyId: A, businessName: "Alpha", status: "ACTIVE" },
      { id: "cAx", agencyId: A, businessName: "Alpha Gone", status: "CANCELLED" },
      { id: "cB", agencyId: B, businessName: "Bravo", status: "ACTIVE" },
    ],
    ids: [
      { clientAccountId: "cA", externalId: custA },
      { clientAccountId: "cA", externalId: custA2 },
      { clientAccountId: "cAx", externalId: "3333333333" },
      { clientAccountId: "cB", externalId: custB },
    ],
    lsaAutomationConfig: [
      { lsaCustomerId: custA, enabled: true, initialTemplate: "Hi there", callTranscription: true, portalSyncEnabled: true, rateCallAnalysis: true, rateMessageAnalysis: true, alertsEnabled: true, businessInfo: null },
      { lsaCustomerId: "3333333333", enabled: true, initialTemplate: "Hi", callTranscription: false },
    ],
    lsaLead: [
      { id: leadOfA, lsaCustomerId: custA, googleLeadId: "gA", leadType: "MESSAGE", status: "NEW", ratingProposal: "BAD", ratingRationale: "Spam", ratingDismissedAt: null, feedbackSubmitted: false, rating: null, lastReadAt: null, googleStatusSyncState: "FAILED", googleStatusSyncError: "403 for info@team.marketing", createdAt: new Date(), updatedAt: new Date() },
      { id: leadOfB, lsaCustomerId: custB, googleLeadId: "gB", leadType: "MESSAGE", status: "NEW", ratingProposal: "BAD", ratingDismissedAt: null, feedbackSubmitted: false, rating: null, lastReadAt: null, createdAt: new Date(), updatedAt: new Date() },
    ],
    lsaMessage: [
      { id: "mA", leadId: leadOfA, direction: "INBOUND", source: "LEAD", body: "Need a plumber", sentAt: new Date() },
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
const leadA = () => t.lsaLead.find((l) => l.id === leadOfA)!;
const cfgA = () => t.lsaAutomationConfig.find((c) => c.lsaCustomerId === custA)!;

beforeEach(() => {
  jest.clearAllMocks();
  t = tables();
  db = fakeLsaDb(t);
  asAgency(A);
  checkClientLogins.mockImplementation(async (ids: string[]) => new Map(ids.map((id) => [id, { ok: true, kind: "AGENCY" }])));
  appendLeadConversation.mockResolvedValue(undefined);
  provideLeadFeedback.mockResolvedValue(undefined);
  syncClientLeads.mockResolvedValue([]);
  analyzeLeadsForCustomer.mockResolvedValue({ proposed: 0 });
});

/** Every portal write, called on agency A's records. */
const writes: [string, () => Promise<unknown>][] = [
  ["mark read", () => markPortalLsaRead(custA)],
  ["reply", () => sendPortalLsaReply(custA, leadOfA, "Hello")],
  ["status", () => setPortalLsaLeadStatus(custA, leadOfA, "BOOKED")],
  ["submit proposal", () => submitPortalLsaProposal(custA, leadOfA)],
  ["dismiss proposal", () => dismissPortalLsaProposal(custA, leadOfA)],
  ["feedback", () => submitPortalLsaFeedback(custA, leadOfA, "GOOD")],
  ["settings", () => savePortalLsaSettings(custA, { enabled: false })],
  ["add clients", () => addPortalLsaClients([custA2])],
  ["run now", () => runPortalLsaNow(custA)],
];

const untouched = () => {
  expect(leadA()).toMatchObject({ status: "NEW", ratingDismissedAt: null, feedbackSubmitted: false, rating: null, lastReadAt: null });
  expect(cfgA().enabled).toBe(true);
  expect(t.lsaAutomationConfig).toHaveLength(2);
  expect(t.lsaMessage).toHaveLength(1);
  expect(appendLeadConversation).not.toHaveBeenCalled();
  expect(provideLeadFeedback).not.toHaveBeenCalled();
  expect(syncClientLeads).not.toHaveBeenCalled();
  expect(analyzeLeadsForCustomer).not.toHaveBeenCalled();
  expect(t.portalRunNow).toEqual([]);
};

describe.each(writes)("%s", (_name, fn) => {
  it("agency B can't touch agency A's account: Not found, nothing changes", async () => {
    asAgency(B);
    await expect(fn()).resolves.toEqual(NOT_FOUND);
    untouched();
  });

  it("MEMBER is refused", async () => {
    asTeam("MEMBER");
    await expect(fn()).resolves.toEqual(READ_ONLY);
    untouched();
  });

  it("is refused when tool:lsa is off", async () => {
    features(A, []);
    await expect(fn()).resolves.toEqual(FEATURE_OFF);
    untouched();
  });
});

describe("lead ids are checked against the customer id", () => {
  it.each([
    ["reply", () => sendPortalLsaReply(custB, leadOfA, "Hello")],
    ["status", () => setPortalLsaLeadStatus(custB, leadOfA, "BOOKED")],
    ["submit proposal", () => submitPortalLsaProposal(custB, leadOfA)],
    ["dismiss proposal", () => dismissPortalLsaProposal(custB, leadOfA)],
    ["feedback", () => submitPortalLsaFeedback(custB, leadOfA, "BAD", "Spam")],
  ] as [string, () => Promise<unknown>][])("a lead id from agency A under B's customer id is Not found (%s)", async (_n, fn) => {
    asAgency(B);
    await expect(fn()).resolves.toEqual(NOT_FOUND);
    untouched();
  });

  it("a lead id from agency A under B's customer id is Not found (reads)", async () => {
    asAgency(B);
    expect(await getPortalLsaLead(custB, leadOfA)).toBeNull();
    expect(await getPortalLsaLeadThread(custB, leadOfA)).toBeNull();
  });
});

describe("the agency's own cancelled client is Not found", () => {
  const cancelled = "3333333333";
  beforeEach(() => features(A, ["tool:lsa", "run:lsa"]));

  it.each([
    ["run now", () => runPortalLsaNow(cancelled)],
    ["save settings", () => savePortalLsaSettings(cancelled, { businessInfo: "x" })],
    ["mark read", () => markPortalLsaRead(cancelled)],
  ] as [string, () => Promise<unknown>][])("%s", async (_n, fn) => {
    await expect(fn()).resolves.toEqual(NOT_FOUND);
    expect(syncClientLeads).not.toHaveBeenCalled();
    expect(t.lsaAutomationConfig.find((c) => c.lsaCustomerId === cancelled)!.businessInfo).toBeUndefined();
    expect(t.portalRunNow).toEqual([]);
  });

  it("reads", async () => {
    expect(await getPortalLsaSettings(cancelled)).toBeNull();
    expect(await getPortalLsaAccount(cancelled)).toBeNull();
    expect(await listPortalLsaLeads(cancelled)).toEqual([]);
  });
});

describe("settings", () => {
  it("savePortalLsaSettings keeps callTranscription (and every other team-only field)", async () => {
    const r = await savePortalLsaSettings(custA, {
      businessInfo: "We fix pipes",
      callTranscription: false,
      portalSyncEnabled: false,
      rateCallAnalysis: false,
      rateMessageAnalysis: false,
    } as never);
    expect(r).toEqual({ ok: true });
    expect(cfgA()).toMatchObject({
      businessInfo: "We fix pipes",
      callTranscription: true,
      portalSyncEnabled: true,
      rateCallAnalysis: true,
      rateMessageAnalysis: true,
    });
  });

  it("Discord team alerts are platform plumbing: alertsEnabled from the portal changes nothing", async () => {
    expect(await savePortalLsaSettings(custA, { alertsEnabled: false, businessInfo: "x" })).toEqual({ ok: true });
    expect(cfgA()).toMatchObject({ alertsEnabled: true, businessInfo: "x" });
  });

  it("refuses invalid settings without writing", async () => {
    const r = await savePortalLsaSettings(custA, { timezone: "Not/AZone" });
    expect(r).toEqual({ ok: false, error: "Invalid timezone" });
    expect(db.root.lsaAutomationConfig.upsert).not.toHaveBeenCalled();
  });

  it("getPortalLsaSettings: agency users get the team-only switches off; the team sees them", async () => {
    const off = { portalSyncEnabled: false, callTranscription: false, rateMessageAnalysis: false, rateCallAnalysis: false, alertsEnabled: false };
    expect(await getPortalLsaSettings(custA)).toMatchObject({ initialTemplate: "Hi there", ...off });
    asTeam("ADMIN");
    expect(await getPortalLsaSettings(custA)).toMatchObject({ portalSyncEnabled: true, callTranscription: true, rateMessageAnalysis: true, rateCallAnalysis: true, alertsEnabled: true });
  });

  it("getPortalLsaSettings: the agency's own account only", async () => {
    expect(await getPortalLsaSettings(custA)).toMatchObject({ lsaCustomerId: custA, initialTemplate: "Hi there" });
    asAgency(B);
    expect(await getPortalLsaSettings(custA)).toBeNull();
  });
});

describe("add clients", () => {
  it("creates disabled configs from a plain template, only for the agency's own ids", async () => {
    expect(await addPortalLsaClients([custA2])).toEqual({ ok: true });
    const created = t.lsaAutomationConfig.find((c) => c.lsaCustomerId === custA2)!;
    expect(created).toMatchObject({ enabled: false });
    // No placeholders: the reply drafter sends the template as is when the sidecar is down.
    expect(created.initialTemplate).not.toMatch(/[{}]/);
    expect(created.initialTemplate.length).toBeGreaterThan(10);
    // An id that already has a config is left alone.
    expect(await addPortalLsaClients([custA])).toEqual({ ok: true });
    expect(cfgA()).toMatchObject({ enabled: true, initialTemplate: "Hi there" });
  });

  it("another agency's id or a cancelled client's id in the list: Not found, nothing is created", async () => {
    expect(await addPortalLsaClients([custA2, custB])).toEqual(NOT_FOUND);
    expect(await addPortalLsaClients(["3333333333"])).toEqual(NOT_FOUND);
    expect(t.lsaAutomationConfig.find((c) => c.lsaCustomerId === custA2)).toBeUndefined();
    expect(await addPortalLsaClients([])).toEqual({ ok: false, error: "Pick at least one account." });
  });
});

describe("leads", () => {
  it("replies go out, are recorded and stop the follow-ups", async () => {
    expect(await sendPortalLsaReply(custA, leadOfA, "  Hello!  ")).toEqual({ ok: true });
    expect(appendLeadConversation).toHaveBeenCalledWith(custA, `customers/${custA}/localServicesLeads/gA`, "Hello!");
    expect(t.lsaMessage.at(-1)).toMatchObject({ leadId: leadOfA, direction: "OUTBOUND", source: "MANUAL", body: "Hello!" });
    expect(leadA()).toMatchObject({ sequenceComplete: true, nextFollowupAt: null });
  });

  it("an empty reply is refused before anything is sent", async () => {
    expect(await sendPortalLsaReply(custA, leadOfA, "   ")).toEqual({ ok: false, error: "Write a reply first." });
    expect(appendLeadConversation).not.toHaveBeenCalled();
  });

  it("a failed send shows the plain message to agency users and the raw one to the team", async () => {
    appendLeadConversation.mockRejectedValue(new Error("PERMISSION_DENIED for info@team.marketing"));
    expect(await sendPortalLsaReply(custA, leadOfA, "Hi")).toEqual({ ok: false, error: "Something went wrong. Ask your account manager." });
    asTeam("ADMIN");
    expect(await sendPortalLsaReply(custA, leadOfA, "Hi")).toEqual({ ok: false, error: "PERMISSION_DENIED for info@team.marketing" });
    expect(t.lsaMessage).toHaveLength(1);
  });

  it("status: only the three internal statuses", async () => {
    expect(await setPortalLsaLeadStatus(custA, leadOfA, "BOOKED")).toEqual({ ok: true });
    expect(leadA().status).toBe("BOOKED");
    expect(await setPortalLsaLeadStatus(custA, leadOfA, "RESPONDED" as never)).toEqual({ ok: false, error: "Not found" });
    expect(leadA().status).toBe("BOOKED");
  });

  it("two submits of one proposal: second is Already handled", async () => {
    let release!: () => void;
    provideLeadFeedback.mockImplementation(() => new Promise<void>((res) => { release = res; }));
    const first = submitPortalLsaProposal(custA, leadOfA);
    await new Promise((r) => setTimeout(r, 0));
    const second = await submitPortalLsaProposal(custA, leadOfA);
    release();
    expect(await first).toEqual({ ok: true });
    expect(second).toEqual({ ok: false, error: "Already handled" });
    expect(provideLeadFeedback).toHaveBeenCalledTimes(1);
    expect(leadA()).toMatchObject({ feedbackSubmitted: true, rating: "BAD" });
  });

  it("dismiss twice: second is Already handled", async () => {
    expect(await dismissPortalLsaProposal(custA, leadOfA)).toEqual({ ok: true });
    expect(leadA().ratingDismissedAt).toBeInstanceOf(Date);
    expect(await dismissPortalLsaProposal(custA, leadOfA)).toEqual({ ok: false, error: "Already handled" });
  });

  it("feedback is sent once; a second rating is Already handled", async () => {
    expect(await submitPortalLsaFeedback(custA, leadOfA, "BAD", "Spam caller")).toEqual({ ok: true });
    expect(provideLeadFeedback).toHaveBeenCalledWith(custA, `customers/${custA}/localServicesLeads/gA`, "BAD", "Spam caller");
    expect(await submitPortalLsaFeedback(custA, leadOfA, "GOOD")).toEqual({ ok: false, error: "Already handled" });
    expect(await submitPortalLsaFeedback(custA, leadOfA, "MEH" as never)).toEqual({ ok: false, error: "Not found" });
  });

  it("a rejected rating shows the plain message and can be tried again", async () => {
    provideLeadFeedback.mockRejectedValueOnce(new Error("Google said no"));
    expect(await submitPortalLsaFeedback(custA, leadOfA, "GOOD")).toEqual({ ok: false, error: "Something went wrong. Ask your account manager." });
    expect(leadA().feedbackSubmitted).toBe(false);
  });

  it("mark read stamps only this account's leads", async () => {
    expect(await markPortalLsaRead(custA)).toEqual({ ok: true });
    expect(leadA().lastReadAt).toBeInstanceOf(Date);
    expect(t.lsaLead.find((l) => l.id === leadOfB)!.lastReadAt).toBeNull();
  });
});

describe("Run now", () => {
  it("refused without run:lsa, once per client per 24 h with it, team viewer unlimited", async () => {
    expect(await runPortalLsaNow(custA)).toEqual({ ok: false, error: "Ask your account manager to run this." });
    features(A, ["tool:lsa", "run:lsa"]);
    expect(await runPortalLsaNow(custA)).toEqual({ ok: true });
    // The limit is per client: the client's other id shares it.
    expect(await runPortalLsaNow(custA2)).toEqual({ ok: false, error: expect.stringMatching(/^You can run this again after .* UTC$/) });
    asTeam("ADMIN");
    expect(await runPortalLsaNow(custA)).toEqual({ ok: true });
    expect(await runPortalLsaNow(custA)).toEqual({ ok: true });
    expect(syncClientLeads).toHaveBeenCalledTimes(3);
    expect(syncClientLeads).toHaveBeenCalledWith(custA, { suppressAlerts: true });
    expect(analyzeLeadsForCustomer).toHaveBeenCalledWith(custA);
    expect(t.portalRunNow).toEqual([expect.objectContaining({ clientAccountId: "cA", tool: "lsa", userId: `u-${A}` })]);
  });

  it("agency B's run:lsa doesn't let B run A's account", async () => {
    asAgency(B);
    expect(await runPortalLsaNow(custA)).toEqual(NOT_FOUND);
    expect(syncClientLeads).not.toHaveBeenCalled();
  });

  it("an account that isn't reachable says so and doesn't use the day's run", async () => {
    features(A, ["tool:lsa", "run:lsa"]);
    checkClientLogins.mockImplementation(async (ids: string[]) => new Map(ids.map((id) => [id, { ok: false, code: "missing" }])));
    expect(await runPortalLsaNow(custA)).toEqual({ ok: false, error: "Local Services Ads isn't set up for this client yet." });
    expect(t.portalRunNow).toEqual([]);
    expect(syncClientLeads).not.toHaveBeenCalled();
  });

  it("a failed sync shows the plain message to agency users", async () => {
    features(A, ["tool:lsa", "run:lsa"]);
    syncClientLeads.mockRejectedValue(new Error("quota for info@team.marketing"));
    expect(await runPortalLsaNow(custA)).toEqual({ ok: false, error: "Something went wrong. Ask your account manager." });
  });
});

describe("reads", () => {
  it("getPortalLsaPage: feature off says so", async () => {
    features(A, []);
    expect(await getPortalLsaPage()).toEqual({ featureOn: false });
  });

  it("getPortalLsaPage: To review when there is something to review, else Clients", async () => {
    expect(await getPortalLsaPage()).toMatchObject({ featureOn: true, tab: "review", canRunNow: false, canWrite: true, host: "portal" });
    leadA().ratingDismissedAt = new Date();
    expect(await getPortalLsaPage()).toMatchObject({ tab: "clients" });
    expect(await getPortalLsaPage("history", "abc")).toMatchObject({ tab: "history" });
    asTeam("ADMIN");
    expect(await getPortalLsaPage()).toMatchObject({ canRunNow: true, host: "team" });
    asTeam("MEMBER");
    expect(await getPortalLsaPage()).toMatchObject({ canWrite: false, host: "portal" });
  });

  it("leads, a lead and its thread: the agency's own account only", async () => {
    expect((await listPortalLsaLeads(custA)).map((l) => l.id)).toEqual([leadOfA]);
    expect(await getPortalLsaAccount(custA)).toEqual({ lsaCustomerId: custA, businessName: "Alpha" });
    const detail = await getPortalLsaLead(custA, leadOfA);
    expect(detail).toMatchObject({ id: leadOfA, messages: [expect.objectContaining({ body: "Need a plumber" })] });
    expect((await getPortalLsaLeadThread(custA, leadOfA))!.messages).toHaveLength(1);
    asAgency(B);
    expect(await listPortalLsaLeads(custA)).toEqual([]);
    expect(await getPortalLsaAccount(custA)).toBeNull();
    expect(await getPortalLsaLead(custA, leadOfA)).toBeNull();
  });

  it("an agency user never sees the Google sync pilot or its raw error; the team does", async () => {
    const detail = await getPortalLsaLead(custA, leadOfA);
    expect(detail).toMatchObject({ portalSyncEnabled: false, googleStatusSyncError: null });
    expect(JSON.stringify(detail)).not.toContain("info@team.marketing");
    asTeam("ADMIN");
    expect(await getPortalLsaLead(custA, leadOfA)).toMatchObject({ portalSyncEnabled: true, googleStatusSyncError: "403 for info@team.marketing" });
  });

  it("call recording flags: the team host gets them, agency users don't", async () => {
    t.lsaMessage.push({ id: "mCall", leadId: leadOfA, direction: "INBOUND", source: "CALL", body: "", sentAt: new Date(), callRecordingDriveFileId: "drive-1", callRecordingUrl: "https://google/rec" });
    const call = (d: { messages: { id: string }[] } | null) => d!.messages.find((m) => m.id === "mCall");
    expect(call(await getPortalLsaLead(custA, leadOfA))).toMatchObject({ hasRecording: false, hasRecordingUrl: false });
    expect(call(await getPortalLsaLeadThread(custA, leadOfA))).toMatchObject({ hasRecording: false, hasRecordingUrl: false });
    asTeam("MEMBER");
    expect(call(await getPortalLsaLead(custA, leadOfA))).toMatchObject({ hasRecording: false, hasRecordingUrl: false });
    asTeam("ADMIN");
    expect(call(await getPortalLsaLead(custA, leadOfA))).toMatchObject({ hasRecording: true, hasRecordingUrl: true });
    expect(call(await getPortalLsaLeadThread(custA, leadOfA))).toMatchObject({ hasRecording: true, hasRecordingUrl: true });
    expect(JSON.stringify(await getPortalLsaLead(custA, leadOfA))).not.toMatch(/drive-1|google\/rec/);
  });

  it("reads need a session", async () => {
    portalAuth.mockResolvedValue(null);
    await expect(getPortalLsaPage()).rejects.toThrow("Please sign in again.");
    await expect(listPortalLsaLeads(custA)).rejects.toThrow("Please sign in again.");
  });
});
