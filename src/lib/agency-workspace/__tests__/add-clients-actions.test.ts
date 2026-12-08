// Auth and server-side re-validation of the Add clients actions (mocked; the database
// behaviour of createAndLinkClients is in create-and-link.integration.test.ts).
const users: Record<string, { role: string; isActive: boolean }> = {};
const clients = [{ id: "c1", businessName: "Acme Plumbing", website: "https://acme.com", createdAt: new Date("2026-12-01") }];
// Other agencies' clients in any status (the foreign-claims query: agencyId { not }).
const foreign: { website: string; status: "ACTIVE" | "ARCHIVED"; createdAt: Date }[] = [];
const owners: unknown[] = [];
type ForeignWhere = { agencyId: { not: string }; status?: unknown; OR: { website: { contains: string; mode: string } }[] };
const foreignWheres: ForeignWhere[] = [];

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => users[where.id] ?? null) },
    clientAccount: {
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        if (typeof where.agencyId !== "object") return clients;
        // The foreign-claims query: record it, then answer as the database would (honouring a status filter if one is sent).
        const w = where as unknown as ForeignWhere;
        foreignWheres.push(w);
        return foreign.filter(
          (f) =>
            (w.status === undefined || w.status === f.status) &&
            w.OR.some((o) => f.website.toLowerCase().includes(o.website.contains.toLowerCase())),
        );
      }),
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
import type { AddClientsData } from "../load-add-clients";

const staff = { userId: "s1", agencyId: "agA", agencyRole: "STAFF", viewer: "agency", canWrite: true };
const acme = { service: "GOOGLE_GBP", externalId: "111", label: "Acme Plumbing", website: "https://acme.com", via: { kind: "reporting", loginId: "L1" }, viaLabel: "x@a.com" };
const greyOther = { service: "GOOGLE_GSC", externalId: "sc-domain:other.com", label: "other.com", website: null, via: { kind: "grey" }, viaLabel: "grey" };
const sel = (picks: unknown[]) => [{ clientAccountId: "c1", picks }] as unknown as Selection[];

beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(users)) delete users[k];
  foreign.length = 0;
  foreignWheres.length = 0;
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
  it("createAndLink: a read-only team MEMBER in the portal is refused", async () => {
    portalAuth.mockResolvedValue({ agencyId: "agA", viewer: "team", userId: "admin1", teamRole: "MEMBER", canWrite: false });
    await expect(createAndLink("agA", sel([]))).rejects.toThrow("Only admins and managers can change this");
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

describe("a team viewer in the agency's portal", () => {
  const teamManager = { viewer: "team", userId: "t2", agencyId: "agA", teamRole: "MANAGER", canWrite: true };
  it("gets the team view (grey errors kept) and acts as themselves", async () => {
    portalAuth.mockResolvedValue(teamManager);
    const d = await loadAddClients("agA");
    expect(d.errors.map((e) => e.via.kind)).toEqual(["grey", "reporting"]);
    await createAndLink("agA", sel([{ service: "GOOGLE_GBP", externalId: "111", via: { kind: "reporting", loginId: "L1" } }]));
    expect(createAndLinkClients).toHaveBeenCalledWith("agA", "t2", expect.any(Array));
    expect(authFn).not.toHaveBeenCalled();
  });
  it("is Forbidden for an agency other than the picked one", async () => {
    portalAuth.mockResolvedValue({ ...teamManager, agencyId: "agB" });
    await expect(createAndLink("agA", sel([]))).rejects.toThrow("Forbidden");
    expect(createAndLinkClients).not.toHaveBeenCalled();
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
  describe("shared account across agencies (I1)", () => {
    const greyAcme = { service: "GOOGLE_GSC", externalId: "sc-domain:acme.com", label: "acme.com", website: null, via: { kind: "grey" }, viaLabel: "grey" };
    const greyAds = { service: "GOOGLE_ADS", externalId: "777", label: "Acme Plumbing", website: null, via: { kind: "grey" }, viaLabel: "grey" };
    const pick = { service: "GOOGLE_GSC", externalId: "sc-domain:acme.com", via: { kind: "grey" } };
    const adsPick = { service: "GOOGLE_ADS", externalId: "777", via: { kind: "grey" } };
    const seenIds = (view: AddClientsData) => view.rows.flatMap((r) => Object.values(r.properties).flat()).map((p) => p?.externalId);
    const expectForeignWhere = (agencyId: string) => {
      expect(foreignWheres.length).toBeGreaterThan(0);
      for (const w of foreignWheres) {
        expect(w).toEqual({ agencyId: { not: agencyId }, OR: [{ website: { contains: "acme.com", mode: "insensitive" } }] });
        expect("status" in w).toBe(false); // any status counts: archiving can't free a domain
      }
    };

    beforeEach(() => {
      listAgencyProperties.mockResolvedValue({ properties: [acme, greyAcme, greyAds], errors: [] });
    });

    it("(a) another agency's client created later on the same domain: refused and hidden for this agency", async () => {
      // agA's client (2026-12-01) came first; agB's client on acme.com was added afterwards.
      foreign.push({ website: "www.acme.com", status: "ACTIVE", createdAt: new Date("2026-12-15") });
      const r = await createAndLink("agA", sel([pick, adsPick]));
      expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([]);
      expect(r.skipped).toEqual([
        { businessName: "(selected client)", reason: "Not available to this agency" },
        { businessName: "(selected client)", reason: "Not available to this agency" },
      ]);
      const view = await loadAddClients("agA");
      expect(seenIds(view)).toEqual(["111"]); // (d) its own reporting login is unaffected
      expectForeignWhere("agA");
    });

    it("(a) the other agency is refused too, though its client is newer", async () => {
      portalAuth.mockResolvedValue({ ...staff, agencyId: "agB" });
      foreign.push({ website: "https://acme.com/", status: "ACTIVE", createdAt: new Date("2026-11-01") });
      const r = await createAndLink("agB", sel([pick, adsPick]));
      expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([]);
      expect(r.skipped.map((s) => s.reason)).toEqual(["Not available to this agency", "Not available to this agency"]);
      expect(seenIds(await loadAddClients("agB"))).toEqual(["111"]);
      expectForeignWhere("agB");
    });

    it("(c) an archived client of another agency still blocks", async () => {
      foreign.push({ website: "acme.com", status: "ARCHIVED", createdAt: new Date("2026-12-15") });
      const r = await createAndLink("agA", sel([pick]));
      expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([]);
      expect(r.skipped).toEqual([{ businessName: "(selected client)", reason: "Not available to this agency" }]);
      expect(seenIds(await loadAddClients("agA"))).toEqual(["111"]);
      expectForeignWhere("agA");
    });

    it("(b) a grey no-domain Ads named like a reporting-login row is refused and not joined", async () => {
      // Only the agency's own reporting GBP (no website) is named "B Client"; the client has no website.
      const ownNoSite = { service: "GOOGLE_GBP", externalId: "222", label: "B Client", website: null, via: { kind: "reporting", loginId: "L1" }, viaLabel: "x@a.com" };
      const greyB = { service: "GOOGLE_ADS", externalId: "888", label: "B Client", website: null, via: { kind: "grey" }, viaLabel: "grey" };
      listAgencyProperties.mockResolvedValue({ properties: [ownNoSite, greyB], errors: [] });
      const bPick = { service: "GOOGLE_ADS", externalId: "888", via: { kind: "grey" } };
      const r = await createAndLink("agA", sel([bPick]));
      expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([]);
      expect(r.skipped).toEqual([{ businessName: "(selected client)", reason: "Not available to this agency" }]);
      const view = await loadAddClients("agA");
      expect(view.rows.map((row) => row.key)).toEqual(["name:bclient"]);
      expect(seenIds(view)).toEqual(["222"]);
    });

    describe("subdomain overlap", () => {
      const ownSite = clients[0].website;
      afterEach(() => {
        clients[0].website = ownSite;
      });
      const setup = (site: string, greyDomain: string) => {
        clients[0].website = site;
        const g = { service: "GOOGLE_GSC", externalId: `sc-domain:${greyDomain}`, label: greyDomain, website: null, via: { kind: "grey" }, viaLabel: "grey" };
        listAgencyProperties.mockResolvedValue({ properties: [acme, g], errors: [] });
        return { service: "GOOGLE_GSC", externalId: `sc-domain:${greyDomain}`, via: { kind: "grey" } };
      };

      it("A on order.acme.com is blocked by B's client on acme.com (the query finds the apex)", async () => {
        const p = setup("https://order.acme.com", "order.acme.com");
        foreign.push({ website: "https://www.acme.com/", status: "ACTIVE", createdAt: new Date("2026-11-01") });
        const r = await createAndLink("agA", sel([p]));
        expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([]);
        expect(r.skipped).toEqual([{ businessName: "(selected client)", reason: "Not available to this agency" }]);
        expect(foreignWheres[0]).toEqual({
          agencyId: { not: "agA" },
          OR: [{ website: { contains: "order.acme.com", mode: "insensitive" } }, { website: { contains: "acme.com", mode: "insensitive" } }],
        });
        expect(seenIds(await loadAddClients("agA"))).toEqual(["111"]);
      });

      it("A on acme.com is blocked by B's client on shop.acme.com", async () => {
        const p = setup("acme.com", "acme.com");
        foreign.push({ website: "shop.acme.com", status: "ARCHIVED", createdAt: new Date("2026-12-15") });
        const r = await createAndLink("agA", sel([p]));
        expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([]);
        expect(r.skipped).toEqual([{ businessName: "(selected client)", reason: "Not available to this agency" }]);
        expect(seenIds(await loadAddClients("agA"))).toEqual(["111"]);
      });

      it("notacme.com is not blocked by B's client on acme.com", async () => {
        const p = setup("notacme.com", "notacme.com");
        foreign.push({ website: "acme.com", status: "ACTIVE", createdAt: new Date("2026-11-01") });
        await createAndLink("agA", sel([p]));
        expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([p]);
      });

      it("acme.com is not blocked by B's client on notacme.com, though the search returns it", async () => {
        const p = setup("acme.com", "acme.com");
        foreign.push({ website: "notacme.com", status: "ACTIVE", createdAt: new Date("2026-11-01") });
        await createAndLink("agA", sel([p]));
        expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([p]);
      });
    });

    it("(e) a domain only this agency uses: the grey property and its no-domain Ads pass", async () => {
      foreign.push({ website: "acme-roofing.org", status: "ACTIVE", createdAt: new Date("2026-11-01") }); // a different domain
      await createAndLink("agA", sel([pick, adsPick]));
      expect(createAndLinkClients.mock.calls[0][2][0].picks).toEqual([pick, adsPick]);
      expect(seenIds(await loadAddClients("agA")).sort()).toEqual(["111", "777", "sc-domain:acme.com"]);
      expectForeignWhere("agA");
    });
  });
  it("revalidates the four routes after a batch", async () => {
    await createAndLink("agA", sel([]));
    const paths = (revalidatePath as jest.Mock).mock.calls.map((c) => c[0]);
    expect(paths).toEqual(["/portal", "/portal/add-clients", "/admin/agencies/agA", "/admin/agencies/agA/add-clients"]);
  });
});
