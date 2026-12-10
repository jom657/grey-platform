import { fakeLsaDb, type LsaTables } from "./fake-lsa-db";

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
const checkClientLogins = jest.fn();
jest.mock("@/lib/platform/client-login", () => ({ checkClientLogins: (...a: unknown[]) => checkClientLogins(...a) }));

import { loadLsaPage, lsaCounts } from "../lsa";
import { PAGE_SIZE } from "../types";

const A = "agA";
const B = "agB";
const now = Date.now();
const daysAgo = (d: number) => new Date(now - d * 86_400_000);

function tables(): LsaTables {
  return {
    agency: [
      { id: A, name: "Agency Designs", kind: "WHITE_LABEL", features: ["tool:lsa"] },
      { id: B, name: "Glos Digital", kind: "WHITE_LABEL", features: ["tool:lsa"] },
      { id: "agC", name: "Off Agency", kind: "WHITE_LABEL", features: [] },
    ],
    clientAccount: [
      { id: "cA1", agencyId: A, businessName: "Alpha", status: "ACTIVE" },
      { id: "cA2", agencyId: A, businessName: "Bravo", status: "ACTIVE" },
      { id: "cA3", agencyId: A, businessName: "Gone", status: "CANCELLED" },
      { id: "cB1", agencyId: B, businessName: "Echo", status: "ACTIVE" },
      { id: "cC1", agencyId: "agC", businessName: "Fox", status: "ACTIVE" },
    ],
    ids: [
      { clientAccountId: "cA1", externalId: "1111111111" },
      { clientAccountId: "cA1", externalId: "1111111112" },
      { clientAccountId: "cA2", externalId: "2222222222" },
      { clientAccountId: "cA3", externalId: "3333333333" },
      { clientAccountId: "cB1", externalId: "4444444444" },
      { clientAccountId: "cC1", externalId: "5555555555" },
    ],
    lsaAutomationConfig: [
      { lsaCustomerId: "1111111111", enabled: true, autoRateEnabled: true, initialTemplate: "Hi" },
      { lsaCustomerId: "2222222222", enabled: true, autoRateEnabled: false, initialTemplate: "Hi" },
      { lsaCustomerId: "3333333333", enabled: true, autoRateEnabled: false, initialTemplate: "Hi" },
      { lsaCustomerId: "4444444444", enabled: false, autoRateEnabled: false, initialTemplate: "Hi" },
    ],
    lsaLead: [
      { id: "L1", lsaCustomerId: "1111111111", googleLeadId: "g1", serviceId: "plumber_drain", ratingProposal: "BAD", ratingReasonCategory: "SPAM", ratingRationale: "Looks like spam", ratingConfidence: 90, ratingProposedAt: daysAgo(1), ratingDismissedAt: null, feedbackSubmitted: false, rating: null, lastSyncedAt: daysAgo(0.1), updatedAt: daysAgo(1) },
      { id: "L2", lsaCustomerId: "1111111111", googleLeadId: "g2", serviceId: null, ratingProposal: "GOOD", ratingDismissedAt: null, feedbackSubmitted: true, rating: "GOOD", ratingReasonCategory: "VALID", lastSyncedAt: daysAgo(0.5), updatedAt: daysAgo(2) },
      { id: "L3", lsaCustomerId: "2222222222", googleLeadId: "g3", ratingProposal: "GOOD", ratingDismissedAt: daysAgo(1), feedbackSubmitted: false, lastSyncedAt: null, updatedAt: daysAgo(1) },
      { id: "L4", lsaCustomerId: "3333333333", googleLeadId: "g4", ratingProposal: "BAD", ratingProposedAt: daysAgo(1), ratingDismissedAt: null, feedbackSubmitted: false, lastSyncedAt: daysAgo(1), updatedAt: daysAgo(1) },
      { id: "L5", lsaCustomerId: "4444444444", googleLeadId: "g5", ratingProposal: "BAD", ratingProposedAt: daysAgo(1), ratingDismissedAt: null, feedbackSubmitted: false, lastSyncedAt: daysAgo(1), updatedAt: daysAgo(1) },
    ],
    lsaMessage: [
      { id: "m1", leadId: "L1", direction: "OUTBOUND", source: "AUTO_REPLY", body: "Thanks for reaching out", sentAt: daysAgo(1.5) },
      { id: "m2", leadId: "L1", direction: "INBOUND", source: "LEAD", body: "Need a plumber", sentAt: daysAgo(1.6) },
      { id: "m3", leadId: "L4", direction: "OUTBOUND", source: "MANUAL", body: "Cancelled client reply", sentAt: daysAgo(1) },
      { id: "m4", leadId: "L5", direction: "OUTBOUND", source: "FOLLOWUP", body: "B follow-up", sentAt: daysAgo(1) },
    ],
    portalRunNow: [],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  db = fakeLsaDb(tables());
  // Bravo (cA2) has no working Ads login.
  checkClientLogins.mockImplementation(async (ids: string[]) =>
    new Map(ids.map((id) => [id, id === "cA2" ? { ok: false, code: "missing" } : { ok: true, kind: "AGENCY" }])),
  );
});

describe("loadLsaPage", () => {
  it("Clients: one row per linked id of the agency's ACTIVE clients, problem first", async () => {
    const d = await loadLsaPage(A, "clients", 1, { rawErrors: false });
    expect(d.counts.clients).toBe(3);
    expect(d.clients!.items.map((r) => [r.rowKey, r.status])).toEqual([
      ["2222222222", "problem"],
      ["1111111112", "setup"],
      ["1111111111", "on"],
    ]);
    const [bravo, alphaNew, alpha] = d.clients!.items;
    expect(bravo).toMatchObject({
      clientAccountId: "cA2",
      businessName: "Bravo",
      problem: "Can't reach this Local Services account",
      fixHref: "/portal/settings?tab=accounts",
      next: "Every 10 min",
    });
    // A client with two ids shows which one each row is.
    expect(alphaNew).toMatchObject({
      clientAccountId: "cA1",
      businessName: "Alpha · 1111111112",
      fixHref: "/portal/tools/lsa?tab=clients&settings=1111111112",
      last: null,
      next: null,
    });
    expect(alpha).toMatchObject({
      fixHref: null,
      mode: "Auto-reply · rates leads",
      last: daysAgo(0.1).toISOString(),
      next: "Every 10 min",
    });
    expect(bravo.mode).toBe("Auto-reply");
    expect(JSON.stringify(d)).not.toContain("3333333333");
    expect(JSON.stringify(d)).not.toContain("4444444444");
  });

  it("checks logins in one batch, only for the agency's clients", async () => {
    await loadLsaPage(A, "clients", 1, { rawErrors: false });
    expect(checkClientLogins).toHaveBeenCalledTimes(1);
    expect([...checkClientLogins.mock.calls[0][0]].sort()).toEqual(["cA1", "cA2"]);
    expect(checkClientLogins.mock.calls[0][1]).toBe("GOOGLE_ADS");
  });

  it("a configured id without a login needs setup at the accounts page; one with a login but no config at its settings", async () => {
    db = fakeLsaDb({ ...tables(), lsaAutomationConfig: [] });
    const d = await loadLsaPage(A, "clients", 1, { rawErrors: false });
    expect(d.clients!.items.map((r) => [r.rowKey, r.status, r.fixHref])).toEqual([
      ["1111111111", "setup", "/portal/tools/lsa?tab=clients&settings=1111111111"],
      ["1111111112", "setup", "/portal/tools/lsa?tab=clients&settings=1111111112"],
      ["2222222222", "setup", "/portal/settings?tab=accounts"],
    ]);
  });

  it("To review: open proposals of the agency's ACTIVE clients only", async () => {
    const d = await loadLsaPage(A, "review", 1, { rawErrors: false });
    expect(d.counts.review).toBe(1);
    expect(d.review!.items).toEqual([
      expect.objectContaining({
        leadId: "L1",
        lsaCustomerId: "1111111111",
        businessName: "Alpha · 1111111111",
        service: "Plumber drain",
        proposal: "BAD",
        reasonCategory: "SPAM",
        rationale: "Looks like spam",
        confidence: 90,
        preview: "Thanks for reaching out",
      }),
    ]);
    expect(d.clients).toBeUndefined();
    expect(checkClientLogins).not.toHaveBeenCalled();
  });

  it("History: submitted ratings and sent replies, newest first", async () => {
    const d = await loadLsaPage(A, "history", 1, { rawErrors: false });
    expect(d.counts.history).toBe(2);
    expect(d.history!.items.map((i) => [i.kind, i.id])).toEqual([
      ["message", "m1"],
      ["rating", "L2"],
    ]);
    expect(d.history!.items[0]).toMatchObject({ label: "Auto-reply", text: "Thanks for reaching out", leadId: "L1", lsaCustomerId: "1111111111" });
    expect(d.history!.items[1]).toMatchObject({ label: "Rated GOOD", at: daysAgo(2).toISOString(), businessName: "Alpha · 1111111111" });
    expect(JSON.stringify(d)).not.toContain("Cancelled client reply");
    expect(JSON.stringify(d)).not.toContain("B follow-up");
  });

  it("add-clients candidates are the agency's ids without a config", async () => {
    const d = await loadLsaPage(A, "review", 1, { rawErrors: false });
    expect(d.candidates).toEqual([{ id: "1111111112", businessName: "Alpha · 1111111112" }]);
  });

  it("pages history 50 at a time and clamps a page past the end", async () => {
    const t = tables();
    for (let i = 0; i < 60; i++) {
      t.lsaMessage.push({ id: `old${i}`, leadId: "L1", direction: "OUTBOUND", source: "FOLLOWUP", body: `old ${i}`, sentAt: daysAgo(10 + i) });
    }
    db = fakeLsaDb(t);
    const p2 = await loadLsaPage(A, "history", 99, { rawErrors: false });
    expect(p2.history).toMatchObject({ page: 2, pages: 2, total: 62 });
    expect(p2.history!.items).toHaveLength(62 - PAGE_SIZE);
    expect(p2.history!.items.at(-1)!.id).toBe("old59");
  });

  it("agency B sees only its own account", async () => {
    const d = await loadLsaPage(B, "clients", 1, { rawErrors: false });
    expect(d.clients!.items).toEqual([expect.objectContaining({ rowKey: "4444444444", status: "off", businessName: "Echo" })]);
    expect(d.counts.review).toBe(1);
  });
});

describe("lsaCounts", () => {
  it("groups by agency with tool:lsa", async () => {
    expect(await lsaCounts("all")).toEqual([
      { agencyId: A, on: 1, setup: 1, problem: 1, review: 1 },
      { agencyId: B, on: 0, setup: 0, problem: 0, review: 1 },
    ]);
    expect(checkClientLogins).toHaveBeenCalledTimes(1);
  });

  it("limits to the agencies asked for", async () => {
    expect(await lsaCounts([B])).toEqual([{ agencyId: B, on: 0, setup: 0, problem: 0, review: 1 }]);
  });
});
