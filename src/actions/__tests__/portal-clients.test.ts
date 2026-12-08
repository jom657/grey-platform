/**
 * @jest-environment node
 */
// Portal client actions: two agencies (A and B), the agency from the session only, ownership through tenantDb.
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

const CLIENTS = [
  { id: "ca1", agencyId: "A", businessName: "Alpha One" },
  { id: "cb1", agencyId: "B", businessName: "Bravo One" },
  { id: "cb2", agencyId: "B", businessName: "Bravo Two" },
];
// Last month's drafts (the "Report ready" pill); agency A's draft must never mark agency B's list.
const DRAFTS = [
  { agencyId: "B", clientAccountId: "cb2" },
  { agencyId: "A", clientAccountId: "ca1" },
];
// Client projects; agency A's project must never link from agency B's list.
const PROJECTS = [
  { id: "pa1", agencyId: "A", clientAccountId: "ca1", name: "Alpha project" },
  { id: "pb1", agencyId: "B", clientAccountId: "cb1", name: "Bravo project" },
];
const agencyHasTasks = jest.fn();
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks }));
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => ({
    project: {
      findMany: async ({ where }: { where: { clientAccountId: { in: string[] } } }) =>
        PROJECTS.filter((p) => p.agencyId === agencyId && where.clientAccountId.in.includes(p.clientAccountId)),
    },
    clientAccount: {
      findFirst: async ({ where }: { where: { id: string } }) => CLIENTS.find((c) => c.agencyId === agencyId && c.id === where.id) ?? null,
      findMany: async ({ where }: { where?: { id?: string | { in: string[] } } } = {}) =>
        CLIENTS.filter((c) => c.agencyId === agencyId)
          .filter((c) => !where?.id || (typeof where.id === "string" ? c.id === where.id : where.id.in.includes(c.id)))
          .sort((a, b) => a.businessName.localeCompare(b.businessName)),
    },
    clientMonthlyReport: {
      findMany: async ({ where }: { where: { clientAccountId: { in: string[] }; status: string } }) =>
        DRAFTS.filter((d) => d.agencyId === agencyId && where.clientAccountId.in.includes(d.clientAccountId)).map((d) => ({ clientAccountId: d.clientAccountId })),
    },
  }),
}));

const tx = { clientDataSourceId: { updateMany: jest.fn() }, clientAccount: { update: jest.fn() } };
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, name: `Agency ${where.id}`, kind: "WHITE_LABEL" })) },
    clientAccount: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const c = CLIENTS.find((x) => x.id === where.id);
        return c ? { id: c.id, agencyId: c.agencyId } : null;
      }),
    },
    agencyGoogleLogin: { findMany: jest.fn(async () => []) },
    clientDataSourceId: { findMany: jest.fn(async () => []) },
    clientDataSource: { findMany: jest.fn(async () => []) },
    clientConnection: { findMany: jest.fn(async () => []) },
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
  },
}));

const createClientRecord = jest.fn();
jest.mock("@/lib/clients/create", () => ({ createClientRecord }));
const applyClientAccountPatch = jest.fn();
jest.mock("@/lib/clients/update", () => ({ applyClientAccountPatch }));

const syncClientDataSourceIds = jest.fn();
jest.mock("@/lib/platform/data-source-ids", () => ({
  ...jest.requireActual("@/lib/platform/data-source-ids"),
  syncClientDataSourceIds,
}));
const listVisibleFor = jest.fn();
jest.mock("@/lib/platform/visible-properties", () => ({ listVisibleProperties: listVisibleFor }));
const checkClientLogin = jest.fn();
jest.mock("@/lib/platform/client-login", () => ({
  ...jest.requireActual("@/lib/platform/client-login"),
  checkClientLogin,
}));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/platform-health/after-fix", () => ({ clientFixSelectors: jest.fn(), reconcileAfterFix: jest.fn() }));

import {
  createPortalClient,
  getPortalDataSources,
  listPortalClientAccounts,
  listPortalVisibleProperties,
  setPortalDataSourceIds,
  updatePortalClient,
} from "../portal-clients";
import { DataSourceIdTakenError } from "@/lib/platform/data-source-ids";
import prisma from "@/lib/prisma";

const asB = { userId: "u1", agencyId: "B", agencyRole: "OWNER", viewer: "agency", canWrite: true };
const member = { agencyId: "B", viewer: "team", userId: "admin", teamRole: "MEMBER", canWrite: false };

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(asB);
  agencyHasTasks.mockResolvedValue(false);
  createClientRecord.mockImplementation(async (d: { agencyId: string }) => ({ id: "cb1", ...d }));
  applyClientAccountPatch.mockResolvedValue({});
  syncClientDataSourceIds.mockResolvedValue(undefined);
  checkClientLogin.mockResolvedValue({ ok: true, kind: "AGENCY" });
});

describe("listPortalClientAccounts", () => {
  it("lists only the session agency's clients, with team-only parts empty", async () => {
    const rows = await listPortalClientAccounts();
    expect(rows.map((r) => r.id)).toEqual(["cb1", "cb2"]);
    expect(rows[0]).toMatchObject({ agency: { id: "B" }, linkedProject: null, servicePlans: [], billing: null, liveBilling: null });
  });
  it("links each client's own project when the agency has tasks", async () => {
    agencyHasTasks.mockResolvedValue(true);
    const rows = await listPortalClientAccounts();
    expect(rows.map((r) => [r.id, r.linkedProject?.id ?? null])).toEqual([
      ["cb1", "pb1"],
      ["cb2", null],
    ]);
    expect(agencyHasTasks).toHaveBeenCalledWith("B");
    // The project page makes the project on the first write, so every client's opens.
    expect(rows.every((r) => r.projectOpenable === true)).toBe(true);
  });
  it("links no projects when tasks are off", async () => {
    const rows = await listPortalClientAccounts();
    expect(rows.every((r) => r.linkedProject === null && r.projectOpenable === false)).toBe(true);
  });
  it("needs a session", async () => {
    portalAuth.mockResolvedValue(null);
    await expect(listPortalClientAccounts()).rejects.toThrow("Please sign in again.");
  });
  it("marks reportReady from the agency's own drafts only", async () => {
    const rows = await listPortalClientAccounts();
    expect(rows.map((r) => [r.id, r.reportReady])).toEqual([
      ["cb1", false],
      ["cb2", true],
    ]);
  });
});

describe("createPortalClient", () => {
  it("stores the session's agency even when the input says another", async () => {
    await createPortalClient({ businessName: "New Co", agencyId: "A" });
    expect(createClientRecord.mock.calls[0][0]).toMatchObject({ businessName: "New Co", agencyId: "B" });
  });
  it("strips fields an agency can't set", async () => {
    await createPortalClient({ businessName: "New Co", gbpLocationIds: "1", lsaCustomerId: "2", notes: "x", stripeCustomerId: "s" });
    const data = createClientRecord.mock.calls[0][0];
    for (const k of ["gbpLocationIds", "lsaCustomerId", "notes", "stripeCustomerId"]) expect(data).not.toHaveProperty(k);
  });
  it("requires a business name", async () => {
    await expect(createPortalClient({ website: "x.com" })).rejects.toThrow();
    expect(createClientRecord).not.toHaveBeenCalled();
  });
  it("refuses a status other than ACTIVE or ARCHIVED", async () => {
    await expect(createPortalClient({ businessName: "X", status: "DELETED" })).rejects.toThrow();
  });
  it("a STAFF user may create", async () => {
    portalAuth.mockResolvedValue({ ...asB, agencyRole: "STAFF" });
    await expect(createPortalClient({ businessName: "X" })).resolves.toBeDefined();
  });
});

describe("updatePortalClient", () => {
  it("refuses another agency's client and a missing one the same way", async () => {
    await expect(updatePortalClient("ca1", { businessName: "Hacked" })).rejects.toThrow("Forbidden");
    await expect(updatePortalClient("nope", { businessName: "x" })).rejects.toThrow("Forbidden");
    expect(applyClientAccountPatch).not.toHaveBeenCalled();
  });
  it("strips ids, billing and unknown fields; keeps the editable ones", async () => {
    await updatePortalClient("cb1", {
      phone: "555",
      gbpLocationIds: "1",
      lsaCustomerId: "2",
      stripeCustomerId: "s",
      billingStatus: "PAID",
      agencyId: "A",
      status: "ARCHIVED",
    });
    expect(applyClientAccountPatch).toHaveBeenCalledWith("cb1", { phone: "555", status: "ARCHIVED" }, expect.objectContaining({ cascadeProjects: false }));
  });
  it("refuses other statuses", async () => {
    await expect(updatePortalClient("cb1", { status: "DELETED" })).rejects.toThrow();
    expect(applyClientAccountPatch).not.toHaveBeenCalled();
  });
  it("a STAFF user may edit", async () => {
    portalAuth.mockResolvedValue({ ...asB, agencyRole: "STAFF" });
    await expect(updatePortalClient("cb1", { phone: "1" })).resolves.toBeDefined();
  });
});

describe("data sources", () => {
  it("B can't read, list or set A's client", async () => {
    await expect(getPortalDataSources("ca1")).resolves.toEqual({ ok: false, error: "Forbidden" });
    await expect(listPortalVisibleProperties("ca1", "GOOGLE_GBP")).resolves.toEqual({ ok: false, error: "Forbidden" });
    await expect(setPortalDataSourceIds("ca1", "GOOGLE_GBP", ["locations/1"])).resolves.toEqual({ ok: false, error: "Forbidden" });
    expect(syncClientDataSourceIds).not.toHaveBeenCalled();
    expect(listVisibleFor).not.toHaveBeenCalled();
  });

  it("sets ids for B's own client", async () => {
    await expect(setPortalDataSourceIds("cb1", "GOOGLE_GA", ["123", { id: "456", label: "Site" }])).resolves.toEqual({ ok: true });
    expect(syncClientDataSourceIds).toHaveBeenCalledWith(tx, "cb1", { GOOGLE_GA: "123,456" });
  });

  it("refuses an id another client already has", async () => {
    syncClientDataSourceIds.mockRejectedValue(new DataSourceIdTakenError("GOOGLE_GA", "123"));
    const r = await setPortalDataSourceIds("cb1", "GOOGLE_GA", ["123"]);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("already belongs to another client") });
  });

  it("shared grey login: refuses a new id and writes nothing", async () => {
    checkClientLogin.mockResolvedValue({ ok: true, kind: "GREY" });
    (prisma.clientDataSourceId.findMany as jest.Mock).mockResolvedValueOnce([{ externalId: "123" }]);
    const r = await setPortalDataSourceIds("cb1", "GOOGLE_GA", ["123", "999"]);
    expect(r).toEqual({ ok: false, error: "Ask your account manager to add this account." });
    expect(syncClientDataSourceIds).not.toHaveBeenCalled();
  });

  it("shared grey login: removing an id is allowed", async () => {
    checkClientLogin.mockResolvedValue({ ok: true, kind: "GREY" });
    (prisma.clientDataSourceId.findMany as jest.Mock).mockResolvedValueOnce([{ externalId: "123" }, { externalId: "456" }]);
    await expect(setPortalDataSourceIds("cb1", "GOOGLE_GA", ["123"])).resolves.toEqual({ ok: true });
    expect(syncClientDataSourceIds).toHaveBeenCalledWith(tx, "cb1", { GOOGLE_GA: "123" });
  });

  it("no working login: refuses a new id and writes nothing", async () => {
    checkClientLogin.mockResolvedValue({ ok: false, code: "not_connected", label: "Not connected" });
    (prisma.clientDataSourceId.findMany as jest.Mock).mockResolvedValueOnce([]);
    const r = await setPortalDataSourceIds("cb1", "GOOGLE_GA", ["999"]);
    expect(r).toEqual({ ok: false, error: "Ask your account manager to add this account." });
    expect(syncClientDataSourceIds).not.toHaveBeenCalled();
  });

  it("the agency's own login may add a new id", async () => {
    await expect(setPortalDataSourceIds("cb1", "GOOGLE_GA", ["999"])).resolves.toEqual({ ok: true });
  });

  it("refuses an unknown service", async () => {
    await expect(setPortalDataSourceIds("cb1", "NOPE" as never, ["1"])).resolves.toEqual({ ok: false, error: "Unknown service" });
  });

  it("never lists what the shared grey login can see", async () => {
    listVisibleFor.mockResolvedValue({ kind: "GREY", items: [{ id: "x", label: "Other agency" }] });
    await expect(listPortalVisibleProperties("cb1", "GOOGLE_GBP")).resolves.toEqual({ ok: true, kind: "GREY", items: [] });
  });
});

describe("read-only team MEMBER", () => {
  beforeEach(() => portalAuth.mockResolvedValue(member));

  it("refuses every write and writes nothing", async () => {
    await expect(createPortalClient({ businessName: "X" })).rejects.toThrow("Only admins and managers can change this");
    await expect(updatePortalClient("cb1", { phone: "1" })).rejects.toThrow("Only admins and managers can change this");
    await expect(setPortalDataSourceIds("cb1", "GOOGLE_GA", ["1"])).resolves.toEqual({ ok: false, error: "Only admins and managers can change this" });
    expect(createClientRecord).not.toHaveBeenCalled();
    expect(applyClientAccountPatch).not.toHaveBeenCalled();
    expect(syncClientDataSourceIds).not.toHaveBeenCalled();
  });

  it("still reads", async () => {
    expect((await listPortalClientAccounts()).map((r) => r.id)).toEqual(["cb1", "cb2"]);
    listVisibleFor.mockResolvedValue({ kind: "AGENCY", items: [{ id: "1", label: "L" }] });
    await expect(listPortalVisibleProperties("cb1", "GOOGLE_GA")).resolves.toMatchObject({ ok: true });
    await expect(getPortalDataSources("cb1")).resolves.toMatchObject({ ok: true });
  });

  it("never shows the client's own login address", async () => {
    (prisma.clientConnection.findMany as jest.Mock).mockResolvedValueOnce([
      { service: "GOOGLE_GA", status: "CONNECTED", accountEmail: "owner@client.test", oauthClientId: "x" },
    ]);
    const r = await getPortalDataSources("cb1");
    if (!r.ok) throw new Error(r.error);
    expect(r.services.every((v) => v.clientLogin === null)).toBe(true);
    expect(JSON.stringify(r)).not.toContain("owner@client.test");
  });

  it("never lists the agency's reporting logins (the login choice is team only)", async () => {
    (prisma.agencyGoogleLogin.findMany as jest.Mock).mockResolvedValueOnce([
      { id: "agl1", accountEmail: "reports@agency.test", status: "CONNECTED", oauthClientId: "x" },
    ]);
    const r = await getPortalDataSources("cb1");
    if (!r.ok) throw new Error(r.error);
    expect(r.services.every((v) => v.agencyLogins.length === 0)).toBe(true);
    expect(JSON.stringify(r)).not.toContain("reports@agency.test");
  });
});
