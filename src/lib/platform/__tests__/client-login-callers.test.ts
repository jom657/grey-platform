/**
 * @jest-environment node
 */
// Task B3: GBP and LSA calls run on the per-client resolver end to end, with ids
// from ClientDataSourceId. The real resolver (resolveClientLogin), the real id
// lookup and the real GBP / LSA callers run against an in-memory database; only
// Google's HTTP layer is mocked (token endpoint + Ads / GBP answers).
// Agencies: Magnet (HOUSE, own logins), agency B (grey only: no own GBP or Ads,
// the platform grey account + grey Ads manager), agency C (own Ads login, BROKEN).
type Status = "CONNECTED" | "BROKEN";
type Row = { status: Status; secrets: Record<string, string> };

const state: {
  clients: Record<string, { agencyId: string; status: string }>;
  agencies: Record<string, { kind: string; features: string[] }>;
  agencyConns: Record<string, Record<string, Row>>;
  platform: Record<string, Row & { accountEmail?: string }>;
  ids: Record<string, { clientAccountId: string; active: boolean; linkStatus?: string | null }>;
} = { clients: {}, agencies: {}, agencyConns: {}, platform: {}, ids: {} };

type IdWhere = {
  service: string;
  active?: boolean;
  dataSource?: { clientAccountId?: string; clientAccount?: { agencyId?: string; agency?: { kind: string }; id?: { in: string[] } } };
};
function idRows(where: IdWhere) {
  return Object.entries(state.ids)
    .filter(([key, r]) => {
      const [service] = key.split(":");
      if (service !== where.service) return false;
      if (where.active && !r.active) return false;
      const ds = where.dataSource ?? {};
      if (ds.clientAccountId && ds.clientAccountId !== r.clientAccountId) return false;
      const c = state.clients[r.clientAccountId];
      const ca = ds.clientAccount ?? {};
      if (ca.agencyId && ca.agencyId !== c.agencyId) return false;
      if (ca.agency && state.agencies[c.agencyId].kind !== ca.agency.kind) return false;
      if (ca.id && !ca.id.in.includes(r.clientAccountId)) return false;
      return true;
    })
    .map(([key, r]) => ({
      externalId: key.split(":")[1],
      linkStatus: r.linkStatus ?? null,
      dataSource: { clientAccountId: r.clientAccountId, clientAccount: { agencyId: state.clients[r.clientAccountId].agencyId } },
    }));
}

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const c = state.clients[where.id];
        return c ? { agencyId: c.agencyId, agency: state.agencies[c.agencyId], dataSources: [] } : null;
      }),
      // Serves both lsaClientRows and the batched login check (checkClientLogins).
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in
          .filter((id) => state.clients[id])
          .map((id) => ({
            id,
            agencyId: state.clients[id].agencyId,
            businessName: id,
            status: state.clients[id].status,
            agency: state.agencies[state.clients[id].agencyId],
            dataSources: [],
            project: null,
          })),
      ),
    },
    clientConnection: { findUnique: jest.fn(async () => null), findMany: jest.fn(async () => []), updateMany: jest.fn() },
    clientDataSourceId: {
      findUnique: jest.fn(async ({ where }: { where: { service_externalId: { service: string; externalId: string } } }) => {
        const { service, externalId } = where.service_externalId;
        const r = state.ids[`${service}:${externalId}`];
        return r
          ? { active: r.active, linkStatus: r.linkStatus ?? null, dataSource: { clientAccountId: r.clientAccountId, clientAccount: { agencyId: state.clients[r.clientAccountId].agencyId } } }
          : null;
      }),
      findMany: jest.fn(async ({ where }: { where: IdWhere }) => idRows(where)),
    },
    agency: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => state.agencies[where.id] ?? null) },
    agencyConnection: {
      findUnique: jest.fn(async ({ where }: { where: { agencyId_service: { agencyId: string; service: string } } }) => {
        const { agencyId, service } = where.agencyId_service;
        const r = state.agencyConns[agencyId]?.[service];
        return r
          ? { id: `ac_${agencyId}_${service}`, status: r.status, oauthClientId: "plat-id", secretsEnc: `enc:${JSON.stringify(r.secrets)}`, agency: { name: agencyId } }
          : null;
      }),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    platformConnection: {
      findUnique: jest.fn(async ({ where }: { where: { service: string } }) => {
        const r = state.platform[where.service];
        return r
          ? { id: `pc_${where.service}`, status: r.status, secretsEnc: `enc:${JSON.stringify(r.secrets)}`, accountEmail: r.accountEmail ?? null }
          : null;
      }),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    lsaLead: { findUnique: jest.fn(), update: jest.fn() },
    lsaAutomationConfig: { findUnique: jest.fn(async () => ({ portalSyncEnabled: true })) },
  },
}));
jest.mock("@/lib/agents/security/crypto", () => ({
  encryptKey: (s: string) => `enc:${s}`,
  decryptKey: (s: string) => s.replace(/^enc:/, ""),
}));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn(async () => {}) }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pullAgencyGbpIds: jest.fn(async () => {}) }));

import prisma from "@/lib/prisma";
import { locationUsableByClient } from "@/lib/agencies/google";
import { replyToReview } from "@/lib/gbp/api";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { resetAdsQuotaPause, searchLeads } from "@/lib/lsa/ads-api";
import { fetchAccountReport } from "@/lib/lsa/api";
import { readyLsaCustomerIds, lsaClientRows } from "@/lib/lsa/clients";
import { listActiveLsaCustomerIds, listLinkedLsaCustomerIds } from "@/lib/lsa/sync";
import { syncLeadStatus } from "@/lib/lsa/portal-sync";
import { ClientLoginError, clearLoginCache } from "../client-login";
import { clearPlatformGoogleCache } from "../google";

const MAGNET = "agency_magnet";
const B = "agency_b";
const C = "agency_c";
const C_MAGNET = "client_magnet";
const C_B = "client_b";
const C_C = "client_c";

const fetchMock = jest.fn();
const ENV = { ...process.env };
const ok = (rt: string, extra: Record<string, string> = {}): Row => ({ status: "CONNECTED", secrets: { refreshToken: rt, ...extra } });

const TOKEN_URL = "https://oauth2.googleapis.com/token";
/** Google: the token endpoint names the refresh token it came from; GBP lists one location; Ads answers empty. */
function google() {
  fetchMock.mockImplementation(async (url: string, init: { body?: unknown }) => {
    if (url === TOKEN_URL) {
      const rt = (init.body as URLSearchParams).get("refresh_token");
      return { ok: true, status: 200, json: async () => ({ access_token: `tok:${rt}`, expires_in: 3600 }), text: async () => "" };
    }
    if (url.endsWith("/accounts")) return { ok: true, status: 200, json: async () => ({ accounts: [{ name: "accounts/1" }] }), text: async () => "" };
    if (url.includes("/accounts/1/locations?")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ locations: [{ name: "locations/71", title: "A" }, { name: "locations/72", title: "B" }] }),
        text: async () => "",
      };
    }
    return { ok: true, status: 200, json: async () => ({ results: [], accountReports: [] }), text: async () => "", headers: new Headers() };
  });
}
const apiCalls = () => fetchMock.mock.calls.filter((c) => c[0] !== TOKEN_URL);
const apiHeaders = (i = 0) => apiCalls()[i][1].headers as Record<string, string>;
const refreshTokensUsed = () =>
  fetchMock.mock.calls.filter((c) => c[0] === TOKEN_URL).map((c) => (c[1].body as URLSearchParams).get("refresh_token"));

function id(service: string, externalId: string, clientAccountId: string, active = true, linkStatus: string | null = null) {
  state.ids[`${service}:${externalId}`] = { clientAccountId, active, linkStatus };
}

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  google();
  global.fetch = fetchMock as unknown as typeof fetch;
  clearLoginCache();
  clearPlatformGoogleCache();
  resetAdsQuotaPause();
  process.env.OUTBOUND_MODE = "live";
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN = "plat-dev";
  state.clients = {
    [C_MAGNET]: { agencyId: MAGNET, status: "ACTIVE" },
    [C_B]: { agencyId: B, status: "ACTIVE" },
    [C_C]: { agencyId: C, status: "ACTIVE" },
  };
  state.agencies = {
    [MAGNET]: { kind: "HOUSE", features: ["tool:gbp", "tool:lsa", "tool:analytics"] },
    [B]: { kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa"] },
    [C]: { kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa"] },
  };
  state.agencyConns = {
    [MAGNET]: { GOOGLE_ADS: ok("magnet-ads-rt", { managerCustomerId: "6530692280" }), GOOGLE_GBP: ok("magnet-gbp-rt") },
    [C]: { GOOGLE_ADS: { status: "BROKEN", secrets: { refreshToken: "c-ads-rt", managerCustomerId: "777" } } },
  };
  state.platform = {
    GOOGLE: { ...ok("grey-rt"), accountEmail: "info@team.marketing" },
    GOOGLE_ADS: { status: "CONNECTED", secrets: { managerCustomerId: "5550001111" } },
  };
  state.ids = {};
  id("GOOGLE_ADS", "1110000001", C_MAGNET);
  id("GOOGLE_ADS", "2220000002", C_B, true, "ACTIVE"); // grey manager link accepted
  id("GOOGLE_ADS", "3330000003", C_C);
  id("GOOGLE_GBP", "71", C_MAGNET);
  id("GOOGLE_GBP", "72", C_B);
});
afterAll(() => {
  process.env = ENV;
});

describe("LSA (Ads) on the resolver", () => {
  it("a grey-only agency's client runs through the grey manager id and the platform developer token", async () => {
    await searchLeads("222-000-0002");
    expect(apiHeaders()).toMatchObject({
      Authorization: "Bearer tok:grey-rt",
      "login-customer-id": "5550001111",
      "developer-token": "plat-dev",
    });
    expect(refreshTokensUsed()).toEqual(["grey-rt"]);
  });

  it("an own-Ads agency (Magnet) uses its own login and manager account, never grey", async () => {
    await searchLeads("1110000001");
    expect(apiHeaders()).toMatchObject({
      Authorization: "Bearer tok:magnet-ads-rt",
      "login-customer-id": "6530692280",
      "developer-token": "plat-dev",
    });
    expect(refreshTokensUsed()).toEqual(["magnet-ads-rt"]);
  });

  it("no developer token: the call goes out without a developer-token header", async () => {
    delete process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN;
    await searchLeads("1110000001");
    expect(apiHeaders()).toMatchObject({ Authorization: "Bearer tok:magnet-ads-rt", "login-customer-id": "6530692280" });
    expect(apiHeaders()).not.toHaveProperty("developer-token");
  });

  it("a BROKEN own login is refused, not dropped to grey; nothing reaches Google", async () => {
    const err = await searchLeads("3330000003").catch((e) => e);
    expect(err).toBeInstanceOf(ClientLoginError);
    expect(err.code).toBe("broken");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a customer id on no client has no login (no house fallback)", async () => {
    await expect(searchLeads("9990000009")).rejects.toMatchObject({ code: "not_connected" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("the Local Services report runs under the grey manager for a grey-only agency", async () => {
    await fetchAccountReport("2220000002", "2026-11-01", "2026-11-30", { bypassCache: true });
    expect(decodeURIComponent(apiCalls()[0][0])).toContain("manager_customer_id:5550001111;customer_id:2220000002");
    expect(apiHeaders().Authorization).toBe("Bearer tok:grey-rt");
  });

  it("feature off: refused before any login is read", async () => {
    state.agencies[B].features = ["tool:gbp"];
    await expect(searchLeads("2220000002")).rejects.toMatchObject({ code: "feature_off" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("LSA readiness = active + tool:lsa + the resolver finds a login", () => {
  it("Magnet's own-login client and the grey-only client are ready; a BROKEN own login is not", async () => {
    const rows = await lsaClientRows();
    const ready = Object.fromEntries(rows.map((r) => [r.lsaCustomerId, r.ready]));
    expect(ready).toEqual({ "1110000001": true, "2220000002": true, "3330000003": false });
    // Readiness never fetches a token.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("no grey Ads manager → the grey-only client isn't ready (Magnet's own login still is)", async () => {
    delete state.platform.GOOGLE_ADS;
    expect([...(await readyLsaCustomerIds())]).toEqual(["1110000001"]);
  });

  it("no developer token → still ready (Ads access is on the Cloud project)", async () => {
    delete process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN;
    expect([...(await readyLsaCustomerIds())].sort()).toEqual(["1110000001", "2220000002"]);
  });

  it("an archived client or tool:lsa off is not ready", async () => {
    state.clients[C_B].status = "ARCHIVED";
    expect([...(await readyLsaCustomerIds())]).toEqual(["1110000001"]);
    state.clients[C_B].status = "ACTIVE";
    state.agencies[B].features = [];
    const row = (await lsaClientRows()).find((r) => r.lsaCustomerId === "2220000002");
    expect(row).toMatchObject({ hasFeature: false, ready: false });
  });
});

describe("grey Ads link must be accepted before the account runs (B3 review)", () => {
  it.each([null, "PENDING", "REFUSED"])("link %s: not ready, and no Ads call is made for it", async (status) => {
    id("GOOGLE_ADS", "2220000002", C_B, true, status);
    const row = (await lsaClientRows()).find((r) => r.lsaCustomerId === "2220000002");
    expect(row).toMatchObject({ loginKind: "GREY", linkStatus: status, ready: false });
    expect([...(await listActiveLsaCustomerIds())]).not.toContain("2220000002");
    await expect(searchLeads("2220000002")).rejects.toMatchObject({ code: "not_connected" });
    await expect(fetchAccountReport("2220000002", "2026-11-01", "2026-11-30", { bypassCache: true })).rejects.toMatchObject({
      code: "not_connected",
    });
    expect(apiCalls()).toHaveLength(0);
  });

  it("ready once the link is ACTIVE, and calls then run on the grey manager", async () => {
    id("GOOGLE_ADS", "2220000002", C_B, true, "PENDING");
    expect((await lsaClientRows()).find((r) => r.lsaCustomerId === "2220000002")?.ready).toBe(false);
    id("GOOGLE_ADS", "2220000002", C_B, true, "ACTIVE");
    expect((await lsaClientRows()).find((r) => r.lsaCustomerId === "2220000002")?.ready).toBe(true);
    await searchLeads("2220000002");
    expect(apiHeaders()).toMatchObject({ "login-customer-id": "5550001111" });
  });

  it("an own-login account needs no grey link", async () => {
    id("GOOGLE_ADS", "1110000001", C_MAGNET, true, null);
    expect((await lsaClientRows()).find((r) => r.lsaCustomerId === "1110000001")?.ready).toBe(true);
  });
});

describe("batched readiness (B3 review)", () => {
  const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

  it("a fixed number of queries however many clients share an agency", async () => {
    for (let i = 0; i < 5; i++) {
      state.clients[`extra_b_${i}`] = { agencyId: B, status: "ACTIVE" };
      id("GOOGLE_ADS", `90000000${i}0`, `extra_b_${i}`, true, "ACTIVE");
    }
    db.agencyConnection.findUnique.mockClear();
    db.platformConnection.findUnique.mockClear();
    db.clientAccount.findMany.mockClear();
    db.clientAccount.findUnique.mockClear();
    const rows = await lsaClientRows();
    expect(rows.filter((r) => r.agencyId === B && r.ready)).toHaveLength(6);
    // One walk per agency (Magnet, B, C), not per client.
    const agencyLookups = db.agencyConnection.findUnique.mock.calls.filter(
      ([a]) => (a as { where: { agencyId_service: { agencyId: string } } }).where.agencyId_service.agencyId === B,
    );
    expect(agencyLookups).toHaveLength(1);
    expect(db.clientAccount.findMany).toHaveBeenCalledTimes(2); // rows + batched check
    expect(db.clientAccount.findUnique).not.toHaveBeenCalled(); // no per-client walk
  });

  it("checkClientLogins gives the same answers as checkClientLogin", async () => {
    const { checkClientLogin, checkClientLogins } = await import("../client-login");
    const batch = await checkClientLogins([C_MAGNET, C_B, C_C, "missing"], "GOOGLE_ADS");
    for (const cid of [C_MAGNET, C_B, C_C, "missing"]) {
      expect(batch.get(cid)).toEqual(await checkClientLogin(cid, "GOOGLE_ADS"));
    }
  });
});

describe("Magnet is listed like any agency (B3 follow-up)", () => {
  it("a Magnet client and an agency-B client, both with Ads ids and own logins, are listed and run on their own agency's login", async () => {
    state.agencyConns[B] = { GOOGLE_ADS: ok("b-ads-rt", { managerCustomerId: "4440004444" }) };
    expect([...(await listActiveLsaCustomerIds())].sort()).toEqual(["1110000001", "2220000002"]);
    expect([...(await listLinkedLsaCustomerIds())].sort()).toEqual(["1110000001", "2220000002", "3330000003"]);
    const rows = await lsaClientRows();
    expect(rows.filter((r) => r.ready).map((r) => [r.lsaCustomerId, r.agencyId])).toEqual([
      ["1110000001", MAGNET],
      ["2220000002", B],
    ]);

    await searchLeads("1110000001");
    await searchLeads("2220000002");
    expect(apiHeaders(0)).toMatchObject({ Authorization: "Bearer tok:magnet-ads-rt", "login-customer-id": "6530692280" });
    expect(apiHeaders(1)).toMatchObject({ Authorization: "Bearer tok:b-ads-rt", "login-customer-id": "4440004444" });
    // Neither borrowed the other's login, and neither fell to grey.
    expect(refreshTokensUsed()).toEqual(["magnet-ads-rt", "b-ads-rt"]);
  });
});

describe("LSA portal sync", () => {
  const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

  it("stays off for a grey-only agency (no LSA_PORTAL session of its own)", async () => {
    db.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "2220000002", googleLeadId: "g1" });
    expect(await syncLeadStatus("2220000002", "l1", "BOOKED")).toMatchObject({ ok: false, code: "ACCESS_DENIED" });
    expect(db.lsaLead.update).not.toHaveBeenCalled();
  });

  it("never borrows Magnet's session for another agency's customer id", async () => {
    state.agencyConns[MAGNET].LSA_PORTAL = { status: "CONNECTED", secrets: { session: "magnet-session" } };
    db.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "2220000002", googleLeadId: "g1" });
    expect(await syncLeadStatus("2220000002", "l1", "BOOKED")).toMatchObject({ ok: false, code: "ACCESS_DENIED" });
  });
});

describe("GBP on the resolver, ids from ClientDataSourceId", () => {
  it("a location resolves to its client's login: Magnet's own, grey for agency B", async () => {
    await replyToReview("accounts/1/locations/71", "r1", "thanks");
    expect(apiHeaders(0).Authorization).toBe("Bearer tok:magnet-gbp-rt");
    clearLoginCache();
    clearPlatformGoogleCache();
    fetchMock.mockClear();
    await replyToReview("accounts/1/locations/72", "r1", "thanks");
    expect(apiHeaders(0).Authorization).toBe("Bearer tok:grey-rt");
  });

  it("a client gets only its own ids, even when its login can see another agency's location", async () => {
    // Agency B's grey login sees both 71 (Magnet's) and 72 (B's).
    expect(await getClientGbpLocationNames(C_B)).toEqual(["accounts/1/locations/72"]);
    expect(await getClientGbpLocationNames(C_MAGNET)).toEqual(["accounts/1/locations/71"]);
  });

  it("agency B can't use agency A's location on a stored row", async () => {
    expect(await locationUsableByClient(C_B, "accounts/1/locations/71")).toBe(false);
    expect(await locationUsableByClient(C_B, "accounts/1/locations/72")).toBe(true);
    expect(await locationUsableByClient(C_MAGNET, "accounts/1/locations/72")).toBe(false);
  });

  it("an inactive id no longer resolves to its client", async () => {
    id("GOOGLE_GBP", "72", C_B, false);
    expect(await locationUsableByClient(C_B, "accounts/1/locations/72")).toBe(false);
    expect(await getClientGbpLocationNames(C_B)).toEqual([]);
  });

  it("isGbpConfigured for a location checks that location's client (grey for B)", async () => {
    expect(await isGbpConfigured({ locationName: "accounts/1/locations/72" })).toBe(true);
    delete state.platform.GOOGLE;
    expect(await isGbpConfigured({ locationName: "accounts/1/locations/72" })).toBe(false);
    expect(await isGbpConfigured({ clientAccountId: C_MAGNET })).toBe(true);
  });

  it("GBP off for the agency: the client has no locations and Google isn't called", async () => {
    state.agencies[B].features = ["tool:lsa"];
    expect(await getClientGbpLocationNames(C_B)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
