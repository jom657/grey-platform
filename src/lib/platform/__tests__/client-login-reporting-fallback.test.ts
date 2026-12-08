/**
 * @jest-environment node
 */
// GA and Search Console have no AgencyConnection row (agency services are GBP,
// Ads, Gmail, Drive): the agency's own login for them is its reporting login
// (AgencyGoogleLogin, "Google Analytics and Search Console" on the Accounts tab).
// The agency step reaches it for GA/GSC when the data source isn't tied to one
// login, so "Agency's" and Automatic both find it. Never another agency's, and a
// BROKEN one stops the walk (no drop to grey).
type Login = { id: string; agencyId: string; status: string; oauthClientId: string | null; createdAt: Date; accountEmail: string };
const state: {
  pinned: string | null;
  agencyRows: Record<string, { id: string; status: string; oauthClientId: string }>;
  logins: Login[];
  greyConnected: boolean;
} = { pinned: null, agencyRows: {}, logins: [], greyConnected: false };

const byService = (where: { agencyId_service: { agencyId: string; service: string } }) => {
  const { agencyId, service } = where.agencyId_service;
  return agencyId === "agA" ? state.agencyRows[service] ?? null : null;
};

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === "c1"
          ? {
              agencyId: "agA",
              agency: { kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa", "tool:analytics"] },
              dataSources: [{ pinned: state.pinned, agencyLoginId: null }],
            }
          : null,
      ),
      findMany: jest.fn(async () => [
        {
          id: "c1",
          agencyId: "agA",
          agency: { kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa", "tool:analytics"] },
          dataSources: [{ pinned: state.pinned, agencyLoginId: null }],
        },
      ]),
    },
    clientConnection: {
      findUnique: jest.fn(async () => null),
      findMany: jest.fn(async () => []),
    },
    agencyConnection: {
      findUnique: jest.fn(async ({ where }: { where: { agencyId_service: { agencyId: string; service: string } } }) => byService(where)),
    },
    agencyGoogleLogin: {
      findMany: jest.fn(async ({ where }: { where: { agencyId: string } }) =>
        state.logins
          .filter((l) => l.agencyId === where.agencyId)
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
      ),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const l = state.logins.find((x) => x.id === where.id);
        return l ? { ...l, secretsEnc: `enc:${JSON.stringify({ refreshToken: `${l.id}-rt` })}` } : null;
      }),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    platformConnection: {
      findUnique: jest.fn(async ({ where }: { where: { service: string } }) =>
        state.greyConnected && where.service === "GOOGLE"
          ? { id: "pc1", status: "CONNECTED", secretsEnc: 'enc:{"refreshToken":"grey-rt"}', accountEmail: "grey@x.test" }
          : null,
      ),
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

import { checkClientLogin, checkClientLogins, clearLoginCache, resolveClientLogin } from "../client-login";
import { clearPlatformGoogleCache } from "../google";

const ENV = { ...process.env };
const fetchMock = jest.fn();
const usedRefreshTokens = () => fetchMock.mock.calls.map((c) => (c[1].body as URLSearchParams).get("refresh_token"));

let t = 0;
const login = (id: string, over: Partial<Login> = {}) => {
  state.logins.push({
    id,
    agencyId: "agA",
    status: "CONNECTED",
    oauthClientId: "plat-id",
    createdAt: new Date(2026, 11, 1, 0, 0, t++),
    accountEmail: `${id}@agency.test`,
    ...over,
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (_u: string, init: { body: URLSearchParams }) => ({
    ok: true,
    status: 200,
    json: async () => ({ access_token: `tok:${init.body.get("refresh_token")}`, expires_in: 3600 }),
    text: async () => "",
  }));
  global.fetch = fetchMock as unknown as typeof fetch;
  clearLoginCache();
  clearPlatformGoogleCache();
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  state.pinned = null;
  state.agencyRows = {};
  state.logins = [];
  state.greyConnected = false;
});
afterAll(() => {
  process.env = ENV;
});

describe.each(["GOOGLE_GA", "GOOGLE_GSC"] as const)("%s: the agency's reporting login is its own login", (service) => {
  it("pinned to Agency's: uses the reporting login", async () => {
    state.pinned = "AGENCY";
    login("agl1");
    await expect(checkClientLogin("c1", service)).resolves.toEqual({ ok: true, kind: "AGENCY" });
    const r = await resolveClientLogin("c1", service);
    expect(r.kind).toBe("AGENCY");
    expect(r.credentialKey).toBe("AGENCY_LOGIN:agl1");
    expect(usedRefreshTokens()).toEqual(["agl1-rt"]);
  });

  it("Automatic: the reporting login comes before the grey account", async () => {
    login("agl1");
    state.greyConnected = true;
    const r = await resolveClientLogin("c1", service);
    expect(r.credentialKey).toBe("AGENCY_LOGIN:agl1");
    expect(usedRefreshTokens()).toEqual(["agl1-rt"]);
  });

  it("several logins: the oldest working one; a BROKEN one is skipped", async () => {
    login("agl-broken", { status: "BROKEN" });
    login("agl-old-client", { oauthClientId: "old-client" });
    login("agl2");
    login("agl3");
    const r = await resolveClientLogin("c1", service);
    expect(r.credentialKey).toBe("AGENCY_LOGIN:agl2");
  });

  it("every reporting login BROKEN: broken, never the grey account", async () => {
    login("agl1", { status: "BROKEN" });
    state.greyConnected = true;
    await expect(checkClientLogin("c1", service)).resolves.toEqual({ ok: false, code: "broken" });
    await expect(resolveClientLogin("c1", service)).rejects.toMatchObject({ code: "broken", step: "AGENCY" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("no reporting login: Automatic falls to grey, Agency's is not connected", async () => {
    state.greyConnected = true;
    await expect(checkClientLogin("c1", service)).resolves.toEqual({ ok: true, kind: "GREY" });
    state.pinned = "AGENCY";
    await expect(checkClientLogin("c1", service)).resolves.toEqual({ ok: false, code: "not_connected" });
  });

  it("another agency's reporting login is never used", async () => {
    state.pinned = "AGENCY";
    login("aglB", { agencyId: "agB" });
    await expect(checkClientLogin("c1", service)).resolves.toEqual({ ok: false, code: "not_connected" });
  });

  it("checkClientLogins (one walk per agency) gives the same answer", async () => {
    login("agl1");
    state.greyConnected = true;
    const out = await checkClientLogins(["c1"], service);
    expect(out.get("c1")).toEqual({ ok: true, kind: "AGENCY" });
  });
});

describe("other services keep their AgencyConnection", () => {
  it.each(["GOOGLE_GBP", "GOOGLE_ADS"] as const)("%s pinned to Agency's with only a reporting login: not connected", async (service) => {
    state.pinned = "AGENCY";
    login("agl1");
    await expect(checkClientLogin("c1", service)).resolves.toEqual({ ok: false, code: "not_connected" });
  });
});
