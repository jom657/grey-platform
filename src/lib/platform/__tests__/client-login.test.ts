/**
 * @jest-environment node
 */
// Task B2: resolveClientLogin, the one per-client login resolver (parity spec §6.1).
// Order: pinned choice if set, else client's own → agency's own → grey → not_connected.
// A BROKEN entry stops the walk. Two agencies throughout: Magnet (HOUSE) and agency B.
type Status = "CONNECTED" | "BROKEN";
// oauthClientId: the OAuth client the grant was made on (B4); unset = the platform client.
type Row = { status: Status; secrets: Record<string, string>; oauthClientId?: string | null };

const state: {
  clients: Record<string, { agencyId: string }>;
  agencies: Record<string, { kind: string; features: string[] }>;
  clientConns: Record<string, Record<string, Row>>;
  agencyConns: Record<string, Record<string, Row>>;
  platform: Record<string, Row & { accountEmail?: string }>;
  pins: Record<string, Record<string, string>>;
} = { clients: {}, agencies: {}, clientConns: {}, agencyConns: {}, platform: {}, pins: {} };

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: {
      findUnique: jest.fn(async ({ where, select }: { where: { id: string }; select: { dataSources?: { where: { service: string } } } }) => {
        const c = state.clients[where.id];
        if (!c) return null;
        const service = select.dataSources?.where.service ?? "";
        const pinned = state.pins[where.id]?.[service];
        return {
          agencyId: c.agencyId,
          agency: state.agencies[c.agencyId],
          dataSources: pinned !== undefined ? [{ pinned }] : [],
        };
      }),
      findMany: jest.fn(async () => []),
    },
    clientConnection: {
      findUnique: jest.fn(async ({ where }: { where: { clientAccountId_service: { clientAccountId: string; service: string } } }) => {
        const { clientAccountId, service } = where.clientAccountId_service;
        const r = state.clientConns[clientAccountId]?.[service];
        return r
          ? {
              id: `cc_${clientAccountId}_${service}`,
              status: r.status,
              secretsEnc: `enc:${JSON.stringify(r.secrets)}`,
              accountEmail: null,
              oauthClientId: r.oauthClientId === undefined ? "plat-id" : r.oauthClientId,
            }
          : null;
      }),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    agency: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => state.agencies[where.id] ?? null),
    },
    // No agency reporting logins here (GA/GSC reporting fallback: client-login-reporting-fallback.test.ts).
    agencyGoogleLogin: { findMany: jest.fn(async () => []) },
    agencyConnection: {
      findUnique: jest.fn(async ({ where }: { where: { agencyId_service: { agencyId: string; service: string } } }) => {
        const { agencyId, service } = where.agencyId_service;
        const r = state.agencyConns[agencyId]?.[service];
        return r
          ? {
              id: `ac_${agencyId}_${service}`,
              status: r.status,
              secretsEnc: `enc:${JSON.stringify(r.secrets)}`,
              oauthClientId: r.oauthClientId === undefined ? "plat-id" : r.oauthClientId,
              agency: { name: agencyId },
            }
          : null;
      }),
      updateMany: jest.fn(async () => ({ count: 1 })),
      findMany: jest.fn(async () => []),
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
  },
}));
jest.mock("@/lib/agents/security/crypto", () => ({
  encryptKey: (s: string) => `enc:${s}`,
  decryptKey: (s: string) => s.replace(/^enc:/, ""),
}));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn(async () => {}) }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pullAgencyGbpIds: jest.fn(async () => {}) }));

import prisma from "@/lib/prisma";
import { notifyDiscord } from "@/lib/notifications/discord";
import { ClientLoginError, clearLoginCache, resolveClientLogin, type GoogleService } from "../client-login";
import { clearPlatformGoogleCache, PLATFORM_GOOGLE_SCOPES } from "../google";
import { clearPlatformGbpCache } from "../gbp-account";

const MAGNET = "agency_magnet";
const AGENCY_B = "agency_b";
const AGENCY_OFF = "agency_off";
const C_MAGNET = "client_magnet";
const C_B = "client_b";
const C_OFF = "client_off";

const fetchMock = jest.fn();
const ENV = { ...process.env };

/** Google's token endpoint: the access token names the refresh token it came from. */
function googleAnswersWithRefreshToken() {
  fetchMock.mockImplementation(async (_url: string, init: { body: URLSearchParams }) => ({
    ok: true,
    status: 200,
    json: async () => ({ access_token: `tok:${init.body.get("refresh_token")}`, expires_in: 3600 }),
    text: async () => "",
  }));
}
const usedRefreshTokens = () => fetchMock.mock.calls.map((c) => (c[1].body as URLSearchParams).get("refresh_token"));

const ok = (rt: string, extra: Record<string, string> = {}): Row => ({ status: "CONNECTED", secrets: { refreshToken: rt, ...extra } });
const broken = (rt: string): Row => ({ status: "BROKEN", secrets: { refreshToken: rt } });

function clientConn(clientId: string, service: string, row: Row) {
  (state.clientConns[clientId] ??= {})[service] = row;
}
function agencyConn(agencyId: string, service: string, row: Row) {
  (state.agencyConns[agencyId] ??= {})[service] = row;
}
function greyConnected() {
  state.platform.GOOGLE = { ...ok("grey-rt"), accountEmail: "info@team.marketing" };
  state.platform.GOOGLE_ADS = { status: "CONNECTED", secrets: { managerCustomerId: "5550001111" } };
}
function pin(clientId: string, service: string, pinned: string | null) {
  (state.pins[clientId] ??= {})[service] = pinned as string;
}

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    if (e instanceof ClientLoginError) return e.code;
    throw e;
  }
}

const accessToken = (login: { auth: { credentials: { access_token?: string | null } } }) => login.auth.credentials.access_token;

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  googleAnswersWithRefreshToken();
  global.fetch = fetchMock as unknown as typeof fetch;
  clearLoginCache();
  clearPlatformGoogleCache();
  clearPlatformGbpCache();
  delete process.env.PLATFORM_GBP_CLIENT_ID;
  delete process.env.PLATFORM_GBP_CLIENT_SECRET;
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN = "plat-dev-token";
  state.clients = { [C_MAGNET]: { agencyId: MAGNET }, [C_B]: { agencyId: AGENCY_B }, [C_OFF]: { agencyId: AGENCY_OFF } };
  state.agencies = {
    [MAGNET]: { kind: "HOUSE", features: ["tool:gbp", "tool:lsa", "tool:analytics"] },
    [AGENCY_B]: { kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa", "tool:analytics"] },
    [AGENCY_OFF]: { kind: "WHITE_LABEL", features: [] },
  };
  state.clientConns = {};
  state.agencyConns = {};
  state.platform = {};
  state.pins = {};
});
afterAll(() => {
  process.env = ENV;
});

const SERVICES: GoogleService[] = ["GOOGLE_GBP", "GOOGLE_ADS", "GOOGLE_GA", "GOOGLE_GSC"];
/** Ads logins of an agency carry its manager account. */
const agencyRow = (service: GoogleService, rt: string) => (service === "GOOGLE_ADS" ? ok(rt, { managerCustomerId: "999" }) : ok(rt));

describe.each(SERVICES)("%s", (service) => {
  it("client's own login → CLIENT, even with the agency and grey connected", async () => {
    clientConn(C_B, service, ok("client-b-rt"));
    agencyConn(AGENCY_B, service, agencyRow(service, "agency-b-rt"));
    greyConnected();
    const login = await resolveClientLogin(C_B, service);
    expect(login.kind).toBe("CLIENT");
    expect(accessToken(login)).toBe("tok:client-b-rt");
    expect(usedRefreshTokens()).toEqual(["client-b-rt"]);
    expect(login.credentialKey).toBe(`CLIENT:cc_${C_B}_${service}`);
  });

  it.each([
    [C_MAGNET, MAGNET],
    [C_B, AGENCY_B],
  ])("agency's own login (%s) → AGENCY", async (clientId, agencyId) => {
    agencyConn(agencyId, service, agencyRow(service, `${agencyId}-rt`));
    greyConnected();
    const login = await resolveClientLogin(clientId, service);
    expect(login.kind).toBe("AGENCY");
    expect(accessToken(login)).toBe(`tok:${agencyId}-rt`);
    expect(login.credentialKey).toBe(`AGENCY:ac_${agencyId}_${service}`);
  });

  it("neither → GREY", async () => {
    greyConnected();
    const login = await resolveClientLogin(C_B, service);
    expect(login.kind).toBe("GREY");
    expect(accessToken(login)).toBe("tok:grey-rt");
    expect(login.credentialKey).toBe("GREY:pc_GOOGLE");
  });

  it("nothing connected → not_connected", async () => {
    expect(await codeOf(resolveClientLogin(C_B, service))).toBe("not_connected");
    expect(await codeOf(resolveClientLogin(C_MAGNET, service))).toBe("not_connected");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("agency's own BROKEN + grey CONNECTED → broken, grey never used", async () => {
    agencyConn(AGENCY_B, service, broken("agency-b-rt"));
    greyConnected();
    expect(await codeOf(resolveClientLogin(C_B, service))).toBe("broken");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("client's own BROKEN stops the walk before the agency's login", async () => {
    clientConn(C_B, service, broken("client-b-rt"));
    agencyConn(AGENCY_B, service, agencyRow(service, "agency-b-rt"));
    expect(await codeOf(resolveClientLogin(C_B, service))).toBe("broken");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("pinned GREY skips a connected agency login", async () => {
    agencyConn(AGENCY_B, service, agencyRow(service, "agency-b-rt"));
    greyConnected();
    pin(C_B, service, "GREY");
    const login = await resolveClientLogin(C_B, service);
    expect(login.kind).toBe("GREY");
    expect(usedRefreshTokens()).toEqual(["grey-rt"]);
  });

  it("pinned login missing → not_connected; pinned login BROKEN → broken (no fallback)", async () => {
    greyConnected();
    pin(C_B, service, "AGENCY");
    expect(await codeOf(resolveClientLogin(C_B, service))).toBe("not_connected");
    pin(C_B, service, "CLIENT");
    clientConn(C_B, service, broken("client-b-rt"));
    expect(await codeOf(resolveClientLogin(C_B, service))).toBe("broken");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("agency B's client never receives agency A's (Magnet's) login", async () => {
    clientConn(C_MAGNET, service, ok("magnet-client-rt"));
    agencyConn(MAGNET, service, agencyRow(service, "magnet-rt"));
    expect(await codeOf(resolveClientLogin(C_B, service))).toBe("not_connected");
    pin(C_B, service, "AGENCY");
    expect(await codeOf(resolveClientLogin(C_B, service))).toBe("not_connected");
    pin(C_B, service, null);
    greyConnected();
    const login = await resolveClientLogin(C_B, service);
    expect(login.kind).toBe("GREY");
    expect(usedRefreshTokens()).not.toContain("magnet-rt");
    expect(usedRefreshTokens()).not.toContain("magnet-client-rt");
    // And the other way round: Magnet's client never gets agency B's login.
    fetchMock.mockClear();
    clearLoginCache();
    state.agencyConns = { [AGENCY_B]: { [service]: agencyRow(service, "agency-b-rt") } };
    state.clientConns = {};
    expect((await resolveClientLogin(C_MAGNET, service)).kind).toBe("GREY");
    expect(usedRefreshTokens()).not.toContain("agency-b-rt");
  });
});

describe("feature gate", () => {
  it.each([
    ["GOOGLE_GBP" as const],
    ["GOOGLE_ADS" as const],
    // C4: GA and Search Console need tool:analytics.
    ["GOOGLE_GA" as const],
    ["GOOGLE_GSC" as const],
  ])("%s: the agency lacks the feature → feature_off before any login is read", async (service) => {
    agencyConn(AGENCY_OFF, service, agencyRow(service, "off-rt"));
    greyConnected();
    expect(await codeOf(resolveClientLogin(C_OFF, service))).toBe("feature_off");
    expect(prisma.agencyConnection.findUnique).not.toHaveBeenCalled();
    expect(prisma.platformConnection.findUnique).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Magnet (HOUSE) gets what its stored features allow, like any agency", async () => {
    greyConnected();
    expect((await resolveClientLogin(C_MAGNET, "GOOGLE_GBP")).kind).toBe("GREY");
    expect((await resolveClientLogin(C_MAGNET, "GOOGLE_ADS")).kind).toBe("GREY");
    expect((await resolveClientLogin(C_MAGNET, "GOOGLE_GA")).kind).toBe("GREY");
    expect((await resolveClientLogin(C_MAGNET, "GOOGLE_GSC")).kind).toBe("GREY");
  });

  it("Magnet (HOUSE) without a stored feature is refused like any agency", async () => {
    state.agencies[MAGNET] = { kind: "HOUSE", features: [] };
    greyConnected();
    expect(await codeOf(resolveClientLogin(C_MAGNET, "GOOGLE_GBP"))).toBe("feature_off");
  });

  it("GA and GSC need tool:analytics only: an agency with just tool:analytics gets them, not GBP", async () => {
    state.agencies[AGENCY_OFF] = { kind: "WHITE_LABEL", features: ["tool:analytics"] };
    greyConnected();
    expect((await resolveClientLogin(C_OFF, "GOOGLE_GA")).kind).toBe("GREY");
    expect((await resolveClientLogin(C_OFF, "GOOGLE_GSC")).kind).toBe("GREY");
    expect(await codeOf(resolveClientLogin(C_OFF, "GOOGLE_GBP"))).toBe("feature_off");
  });

  it("an unknown client → not_connected", async () => {
    expect(await codeOf(resolveClientLogin("nope", "GOOGLE_GBP"))).toBe("not_connected");
  });
});

describe("Ads", () => {
  it("always uses PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN, whichever login is chosen", async () => {
    greyConnected();
    const grey = await resolveClientLogin(C_B, "GOOGLE_ADS");
    expect(grey.developerToken).toBe("plat-dev-token");
    expect(grey.managerCustomerId).toBe("5550001111");

    agencyConn(AGENCY_B, "GOOGLE_ADS", ok("agency-b-rt", { managerCustomerId: "999", developerToken: "agency-own-dev" }));
    const agency = await resolveClientLogin(C_B, "GOOGLE_ADS");
    expect(agency.kind).toBe("AGENCY");
    expect(agency.developerToken).toBe("plat-dev-token");
    expect(agency.managerCustomerId).toBe("999");

    clientConn(C_B, "GOOGLE_ADS", ok("client-b-rt"));
    const client = await resolveClientLogin(C_B, "GOOGLE_ADS");
    expect(client.kind).toBe("CLIENT");
    expect(client.developerToken).toBe("plat-dev-token");
    expect(client.managerCustomerId).toBeUndefined();
  });

  it("no developer token: Ads still resolves (access is on the Cloud project), with no token", async () => {
    delete process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN;
    agencyConn(AGENCY_B, "GOOGLE_ADS", ok("agency-b-rt", { managerCustomerId: "999" }));
    greyConnected();
    const login = await resolveClientLogin(C_B, "GOOGLE_ADS");
    expect(login.kind).toBe("AGENCY");
    expect(login.managerCustomerId).toBe("999");
    expect(login.developerToken).toBeUndefined();
  });

  it("grey Ads needs the grey Ads manager account", async () => {
    state.platform.GOOGLE = ok("grey-rt");
    expect(await codeOf(resolveClientLogin(C_B, "GOOGLE_ADS"))).toBe("not_connected");
    state.platform.GOOGLE_ADS = { status: "BROKEN", secrets: { managerCustomerId: "5550001111" } };
    expect(await codeOf(resolveClientLogin(C_B, "GOOGLE_ADS"))).toBe("broken");
  });

  it("an agency Ads login without a manager account is broken, not a fallthrough to grey", async () => {
    agencyConn(AGENCY_B, "GOOGLE_ADS", ok("agency-b-rt"));
    greyConnected();
    expect(await codeOf(resolveClientLogin(C_B, "GOOGLE_ADS"))).toBe("broken");
  });

  it("other services carry no developer token", async () => {
    greyConnected();
    expect((await resolveClientLogin(C_B, "GOOGLE_GBP")).developerToken).toBeUndefined();
  });
});

describe("revoked grants", () => {
  const revoked = () =>
    fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({}), text: async () => '{"error":"invalid_grant"}' });

  it("a revoked client grant is marked BROKEN, alerts, and fails broken", async () => {
    clientConn(C_B, "GOOGLE_GA", ok("client-b-rt"));
    greyConnected();
    revoked();
    expect(await codeOf(resolveClientLogin(C_B, "GOOGLE_GA"))).toBe("broken");
    expect(prisma.clientConnection.updateMany).toHaveBeenCalledWith({
      where: { clientAccountId: C_B, service: "GOOGLE_GA", status: "CONNECTED" },
      data: { status: "BROKEN", lastError: expect.any(String) },
    });
    expect(notifyDiscord).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1); // never retried on the grey account
  });

  it("a revoked agency grant fails broken", async () => {
    agencyConn(AGENCY_B, "GOOGLE_GBP", ok("agency-b-rt"));
    greyConnected();
    revoked();
    expect(await codeOf(resolveClientLogin(C_B, "GOOGLE_GBP"))).toBe("broken");
    expect(prisma.agencyConnection.updateMany).toHaveBeenCalled();
  });

  it("a revoked grey grant fails broken", async () => {
    greyConnected();
    revoked();
    expect(await codeOf(resolveClientLogin(C_B, "GOOGLE_GSC"))).toBe("broken");
  });
});

describe("tokens", () => {
  it("never puts a token in the result's credentialKey or in an error", async () => {
    clientConn(C_B, "GOOGLE_GBP", ok("client-b-rt"));
    const login = await resolveClientLogin(C_B, "GOOGLE_GBP");
    expect(login.credentialKey).not.toContain("rt");
    expect(login.auth.credentials.refresh_token).toBeUndefined();
    fetchMock.mockResolvedValue({ ok: false, status: 500, text: async () => "oops client-b-rt" });
    clearLoginCache();
    const err = await resolveClientLogin(C_B, "GOOGLE_GBP").catch((e) => e);
    expect(String(err.message)).not.toContain("client-b-rt");
  });

  it("caches per client and service", async () => {
    clientConn(C_B, "GOOGLE_GBP", ok("client-b-rt"));
    await resolveClientLogin(C_B, "GOOGLE_GBP");
    await resolveClientLogin(C_B, "GOOGLE_GBP");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("reconnect needed (B4: grants not made on the platform OAuth client)", () => {
  const SERVICES_B4: GoogleService[] = ["GOOGLE_GBP", "GOOGLE_ADS", "GOOGLE_GA", "GOOGLE_GSC"];

  it.each(SERVICES_B4)("%s: an agency login made on Magnet's old OAuth client is refused as broken, grey never used", async (service) => {
    greyConnected();
    agencyConn(AGENCY_B, service, { ...ok("old-rt", { managerCustomerId: "1112223333" }), oauthClientId: "magnet-old-client" });
    expect(await codeOf(resolveClientLogin(C_B, service))).toBe("broken");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an agency login from before B4 (no OAuth client recorded) is refused too (Magnet's included)", async () => {
    greyConnected();
    agencyConn(MAGNET, "GOOGLE_GBP", { ...ok("pre-b4-rt"), oauthClientId: null });
    expect(await codeOf(resolveClientLogin(C_MAGNET, "GOOGLE_GBP"))).toBe("broken");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a client's own login on another OAuth client stops the walk before the agency's login", async () => {
    agencyConn(AGENCY_B, "GOOGLE_GA", ok("agency-b-rt"));
    clientConn(C_B, "GOOGLE_GA", { ...ok("client-old-rt"), oauthClientId: "someone-else" });
    expect(await codeOf(resolveClientLogin(C_B, "GOOGLE_GA"))).toBe("broken");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an unset platform client flags every grant (nothing is refreshed)", async () => {
    delete process.env.PLATFORM_GOOGLE_CLIENT_ID;
    clientConn(C_B, "GOOGLE_GSC", ok("client-b-rt"));
    expect(await codeOf(resolveClientLogin(C_B, "GOOGLE_GSC"))).toBe("broken");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a login on the platform client still works", async () => {
    agencyConn(AGENCY_B, "GOOGLE_GBP", { ...ok("agency-b-rt"), oauthClientId: "plat-id" });
    const login = await resolveClientLogin(C_B, "GOOGLE_GBP");
    expect(login.kind).toBe("AGENCY");
  });
});

it("grey scopes include analytics.readonly and adwords", () => {
  expect(PLATFORM_GOOGLE_SCOPES).toEqual(
    expect.arrayContaining([
      "https://www.googleapis.com/auth/analytics.readonly",
      "https://www.googleapis.com/auth/adwords",
    ]),
  );
});

// The platform GBP account (PlatformConnection GOOGLE_GBP, the approved Cloud
// project's OAuth client): the grey GBP step uses it first. Jom, 2026-12-05.
describe("platform GBP account", () => {
  const sentClientIds = () => fetchMock.mock.calls.map((c) => (c[1].body as URLSearchParams).get("client_id"));
  beforeEach(() => {
    process.env.PLATFORM_GBP_CLIENT_ID = "gbp-id";
    process.env.PLATFORM_GBP_CLIENT_SECRET = "gbp-secret";
  });

  it("connected: grey GBP uses it, refreshed on the GBP client", async () => {
    greyConnected();
    state.platform.GOOGLE_GBP = { ...ok("gbp-rt"), accountEmail: "gbp@example.com" };
    const login = await resolveClientLogin(C_B, "GOOGLE_GBP");
    expect(login.kind).toBe("GREY");
    expect(accessToken(login)).toBe("tok:gbp-rt");
    expect(login.credentialKey).toBe("GREY:pc_GOOGLE_GBP");
    expect(sentClientIds()).toEqual(["gbp-id"]);
  });

  it("other services keep the platform Google account", async () => {
    greyConnected();
    state.platform.GOOGLE_GBP = ok("gbp-rt");
    const login = await resolveClientLogin(C_B, "GOOGLE_GA");
    expect(accessToken(login)).toBe("tok:grey-rt");
    expect(sentClientIds()).toEqual(["plat-id"]);
  });

  it("not connected: grey GBP falls back to the platform Google account", async () => {
    greyConnected();
    const login = await resolveClientLogin(C_MAGNET, "GOOGLE_GBP");
    expect(accessToken(login)).toBe("tok:grey-rt");
  });

  it("BROKEN: stops the walk, the platform Google account is never used", async () => {
    greyConnected();
    state.platform.GOOGLE_GBP = broken("gbp-rt");
    expect(await codeOf(resolveClientLogin(C_B, "GOOGLE_GBP"))).toBe("broken");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an agency's own GBP login still comes first, and must be on the GBP client", async () => {
    state.platform.GOOGLE_GBP = ok("gbp-rt");
    agencyConn(AGENCY_B, "GOOGLE_GBP", { ...ok("agency-b-rt"), oauthClientId: "gbp-id" });
    const login = await resolveClientLogin(C_B, "GOOGLE_GBP");
    expect(login.kind).toBe("AGENCY");
    expect(sentClientIds()).toEqual(["gbp-id"]);
    agencyConn(AGENCY_B, "GOOGLE_GBP", ok("agency-b-rt")); // made on the platform client
    clearLoginCache();
    expect(await codeOf(resolveClientLogin(C_B, "GOOGLE_GBP"))).toBe("broken");
  });

  it("a client's own GBP login refreshes on the GBP client", async () => {
    clientConn(C_B, "GOOGLE_GBP", { ...ok("client-b-rt"), oauthClientId: "gbp-id" });
    const login = await resolveClientLogin(C_B, "GOOGLE_GBP");
    expect(login.kind).toBe("CLIENT");
    expect(sentClientIds()).toEqual(["gbp-id"]);
  });
});

describe("platform GBP account without its OAuth client", () => {
  it("is skipped: grey GBP uses the platform Google account", async () => {
    greyConnected();
    state.platform.GOOGLE_GBP = broken("gbp-rt");
    const login = await resolveClientLogin(C_B, "GOOGLE_GBP");
    expect(accessToken(login)).toBe("tok:grey-rt");
  });
});
