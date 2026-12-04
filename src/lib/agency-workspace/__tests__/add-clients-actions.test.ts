// Auth and server-side re-validation of the Add clients actions (mocked; the database
// behaviour of createAndLinkClients is in create-and-link.integration.test.ts).
const users: Record<string, { role: string; isActive: boolean }> = {};
const clients = [{ id: "c1", businessName: "Acme Plumbing", website: "https://acme.com", createdAt: new Date("2026-12-01") }];
// Other agencies' ACTIVE clients (the foreign-claims query: agencyId { not }).
const foreign: { website: string; createdAt: Date }[] = [];
const owners: unknown[] = [];

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => users[where.id] ?? null) },
    clientAccount: {
      findMany: jest.fn(async ({ where }: { where: { agencyId: unknown } }) =>
        typeof where.agencyId === "object" ? foreign : clients,
      ),
    },
    clientDataSourceId: { findMany: jest.fn(async () => owners) },
  },
}));

const portalAuth = jest.fn();
const authFn = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, auth: authFn, agencyAuth: jest.fn() }));
jest.mock("@/lib/agencies/google-oauth", () => ({ buildReportingLoginAuthUrl: jest.fn(), signReportingLoginState: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

const listAgencyProperties = jest.fn();
jest.mock("../lister", () => ({ listAgencyProperties }));
const listReportingLogins = jest.fn();
jest.mock("../reporting-logins", () => ({ listReportingLogins }));
const createAndLinkClients = jest.fn();
jest.mock("../create-and-link", () => ({ createAndLinkClients }));

import { revalidatePath } from "next/cache";
import type { Selection } from "../create-and-link";
import { createAndLink, loadAddClients } from "@/actions/agency-workspace";

const staff = { userId: "s1", agencyId: "agA", agencyRole: "STAFF", preview: false };
const acme = { service: "GOOGLE_GBP", externalId: "111", label: "Acme Plumbing", website: "https://acme.com", via: { kind: "reporting", loginId: "L1" }, viaLabel: "x@a.com" };
const greyOther = { service: "GOOGLE_GSC", externalId: "sc-domain:other.com", label: "other.com", website: null, via: { kind: "grey" }, viaLabel: "grey" };
const sel = (picks: unknown[]) => [{ clientAccountId: "c1", picks }] as unknown as Selection[];

beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(users)) delete users[k];
  foreign.length = 0;
  listAgencyProperties.mockResolvedValue({
    properties: [acme, greyOther],
    errors: [
      { via: { kind: "grey" }, viaLabel: "grey", message: "Search Console: down" },
      { via: { kind: "reporting", loginId: "L1" }, viaLabel: "x@a.com", message: "Ads: down" },
    ],
  });
  listReportingLogins.mockResolvedValue([{ id: "L1", accountEmail: "x@a.com", status: "CONNECTED" }, { id: "L2", accountEmail: "y@a.com", status: "BROKEN" }]);
  createAndLinkClients.mockResolvedValue({ created: 0, linked: 1, skipped: [] });
  portalAuth.mockResolvedValue(staff);
});

describe("auth", () => {
  it.each([["loadAddClients", () => loadAddClients("agA")], ["createAndLink", () => createAndLink("agA", [])]])("%s: agency B staff are refused for agency A", async (_n, fn) => {
    portalAuth.mockResolvedValue({ ...staff, agencyId: "agB" });
    await expect(fn()).rejects.toThrow("Forbidden");
  });
  it("createAndLink: a preview is refused", async () => {
    portalAuth.mockResolvedValue({ agencyId: "agA", agencyRole: "OWNER", preview: true, actorUserId: "admin1" });
    await expect(createAndLink("agA", sel([]))).rejects.toThrow("Preview is read-only");
    expect(createAndLinkClients).not.toHaveBeenCalled();
  });
  it("createAndLink: a team MEMBER is refused", async () => {
    portalAuth.mockResolvedValue(null);
    authFn.mockResolvedValue({ user: { id: "t1" } });
    users.t1 = { role: "MEMBER", isActive: true };
    await expect(createAndLink("agA", sel([]))).rejects.toThrow("Forbidden");
  });
  it("createAndLink: the agency's STAFF succeed", async () => {
    const r = await createAndLink("agA", sel([{ service: "GOOGLE_GBP", externalId: "111", via: { kind: "reporting", loginId: "L1" } }]));
    expect(r.linked).toBe(1);
    expect(createAndLinkClients).toHaveBeenCalledWith("agA", "s1", expect.any(Array));
  });
  it("createAndLink: a team MANAGER succeeds", async () => {
    portalAuth.mockResolvedValue(null);
    authFn.mockResolvedValue({ user: { id: "t2" } });
    users.t2 = { role: "MANAGER", isActive: true };
    await createAndLink("agA", sel([{ service: "GOOGLE_GBP", externalId: "111", via: { kind: "reporting", loginId: "L1" } }]));
    expect(createAndLinkClients).toHaveBeenCalledWith("agA", "t2", expect.any(Array));
  });
});

describe("loadAddClients errors", () => {
  it("hides grey-login errors from the agency but keeps the team's", async () => {
    const a = await loadAddClients("agA");
    expect(a.errors.map((e) => e.via.kind)).toEqual(["reporting"]);
    portalAuth.mockResolvedValue(null);
    authFn.mockResolvedValue({ user: { id: "t2" } });
    users.t2 = { role: "ADMIN", isActive: true };
    const t = await loadAddClients("agA");
    expect(t.errors.map((e) => e.via.kind)).toEqual(["grey", "reporting"]);
  });
});

describe("createAndLink re-validation", () => {
  it("passes only visible, unblocked picks via a connected login of this agency", async () => {
    const r = await createAndLink("agA", sel([
      { service: "GOOGLE_GBP", externalId: "111", via: { kind: "reporting", loginId: "L1" } }, // ok
      { service: "GOOGLE_GBP", externalId: "999", via: { kind: "reporting", loginId: "L1" } }, // not visible
      { service: "GOOGLE_GBP", externalId: "111", via: { kind: "reporting", loginId: "L2" } }, // BROKEN login
      { service: "GOOGLE_GBP", externalId: "111", via: { kind: "reporting", loginId: "OTHER" } }, // another agency's login
      { service: "GOOGLE_GSC", externalId: "sc-domain:other.com", via: { kind: "grey" } }, // grey, not this agency's domain
    ]));
    const passed = createAndLinkClients.mock.calls[0][2][0].picks;
    expect(passed).toEqual([{ service: "GOOGLE_GBP", externalId: "111", via: { kind: "reporting", loginId: "L1" } }]);
    expect(r.skipped.filter((s) => s.reason === "Not available to this agency")).toHaveLength(4);
  });
  it("skips a pick owned by another client", async () => {
    owners.push({ service: "GOOGLE_GBP", externalId: "111", dataSource: { clientAccount: { id: "cOther", agencyId: "agB", businessName: "Other" } } });
    await createAndLink("agA", sel([{ service: "GOOGLE_GBP", externalId: "111", via: { kind: "reporting", loginId: "L1" } }]));
    expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([]);
    owners.length = 0;
  });
  it("refuses a shared-account pick whose domain another agency's client had first; that agency can still link it", async () => {
    const greyAcme = { service: "GOOGLE_GSC", externalId: "sc-domain:acme.com", label: "acme.com", website: null, via: { kind: "grey" }, viaLabel: "grey" };
    listAgencyProperties.mockResolvedValue({ properties: [acme, greyAcme], errors: [] });
    const pick = { service: "GOOGLE_GSC", externalId: "sc-domain:acme.com", via: { kind: "grey" } };

    // Agency B's client has had acme.com since November: agency A (client added in December) is refused.
    foreign.push({ website: "www.acme.com", createdAt: new Date("2026-11-01") });
    const a = await createAndLink("agA", sel([pick]));
    expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([]);
    expect(a.skipped.map((s) => s.reason)).toContain("Not available to this agency");
    const view = await loadAddClients("agA");
    const seen = view.rows.flatMap((r) => Object.values(r.properties).flat()).map((p) => p?.externalId);
    expect(seen).not.toContain("sc-domain:acme.com");
    expect(seen).toContain("111"); // its own reporting login is unaffected

    // Seen from the agency that had the domain first, the same pick passes.
    foreign.length = 0;
    foreign.push({ website: "acme.com", createdAt: new Date("2026-12-15") });
    createAndLinkClients.mockClear();
    await createAndLink("agA", sel([pick]));
    expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([pick]);
  });
  it("revalidates the four routes after a batch", async () => {
    await createAndLink("agA", sel([]));
    const paths = (revalidatePath as jest.Mock).mock.calls.map((c) => c[0]);
    expect(paths).toEqual(["/portal", "/portal/add-clients", "/admin/agencies/agA", "/admin/agencies/agA/add-clients"]);
  });
});
