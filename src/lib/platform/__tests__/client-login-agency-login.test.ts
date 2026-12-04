/**
 * @jest-environment node
 */
// Task 6: a data source pinned to an agency reporting login (ClientDataSource.agencyLoginId).
// The walk is that login alone: never the client's own, the agency's, or grey; BROKEN never falls through.
const state: {
  clients: Record<string, { agencyId: string; agencyLoginId: string | null }>;
  logins: Record<string, { id: string; agencyId: string; status: string; secrets: Record<string, string>; oauthClientId: string | null; lastError?: string | null }>;
  clientConnected: boolean;
  greyConnected: boolean;
} = { clients: {}, logins: {}, clientConnected: false, greyConnected: false };

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const c = state.clients[where.id];
        if (!c) return null;
        return {
          agencyId: c.agencyId,
          agency: { kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa", "tool:analytics"] },
          dataSources: [{ pinned: null, agencyLoginId: c.agencyLoginId }],
        };
      }),
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in
          .filter((id) => state.clients[id])
          .map((id) => ({
            id,
            agencyId: state.clients[id].agencyId,
            agency: { kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa", "tool:analytics"] },
            dataSources: [{ pinned: null, agencyLoginId: state.clients[id].agencyLoginId }],
          })),
      ),
    },
    clientConnection: {
      findUnique: jest.fn(async () =>
        state.clientConnected
          ? { id: "cc1", status: "CONNECTED", secretsEnc: 'enc:{"refreshToken":"client-rt"}', accountEmail: null, oauthClientId: "plat-id" }
          : null,
      ),
      findMany: jest.fn(async () => (state.clientConnected ? Object.keys(state.clients).map((id) => ({ clientAccountId: id })) : [])),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    agencyConnection: {
      findUnique: jest.fn(async () => ({ id: "ac1", status: "CONNECTED", oauthClientId: "plat-id", agency: { name: "x" }, secretsEnc: 'enc:{"refreshToken":"agency-rt"}' })),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    agencyGoogleLogin: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const l = state.logins[where.id];
        return l ? { ...l, secretsEnc: `enc:${JSON.stringify(l.secrets)}` } : null;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const l = state.logins[where.id];
        if (!l) return { count: 0 };
        Object.assign(l, data);
        return { count: 1 };
      }),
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

import { ClientLoginError, checkClientLogin, checkClientLogins, clearLoginCache, resolveClientLogin } from "../client-login";
import { clearPlatformGoogleCache } from "../google";

const ENV = { ...process.env };
const fetchMock = jest.fn();
const usedRefreshTokens = () => fetchMock.mock.calls.map((c) => (c[1].body as URLSearchParams).get("refresh_token"));

const login = (id: string, over: Partial<(typeof state.logins)[string]> = {}) => {
  state.logins[id] = { id, agencyId: "agA", status: "CONNECTED", secrets: { refreshToken: `${id}-rt` }, oauthClientId: "plat-id", ...over };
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
  state.clients = { c1: { agencyId: "agA", agencyLoginId: "agl1" }, c2: { agencyId: "agA", agencyLoginId: null } };
  state.logins = {};
  state.clientConnected = false;
  state.greyConnected = false;
});
afterAll(() => {
  process.env = ENV;
});

describe("data source with agencyLoginId", () => {
  it("resolves to that login even when the client has its own connection, agency and grey exist", async () => {
    login("agl1");
    state.clientConnected = true;
    state.greyConnected = true;
    const r = await resolveClientLogin("c1", "GOOGLE_GA");
    expect(r.kind).toBe("AGENCY");
    expect(r.credentialKey).toBe("AGENCY_LOGIN:agl1");
    expect(r.auth.credentials.access_token).toBe("tok:agl1-rt");
    expect(usedRefreshTokens()).toEqual(["agl1-rt"]);
  });

  it("a BROKEN login throws broken and never reaches client, agency or grey", async () => {
    login("agl1", { status: "BROKEN" });
    state.clientConnected = true;
    state.greyConnected = true;
    const err = await resolveClientLogin("c1", "GOOGLE_GA").catch((e) => e);
    expect(err).toBeInstanceOf(ClientLoginError);
    expect(err).toMatchObject({ code: "broken", step: "AGENCY" });
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(checkClientLogin("c1", "GOOGLE_GA")).resolves.toEqual({ ok: false, code: "broken" });
  });

  it("a refresh answering invalid_grant marks the row BROKEN and does not fall back", async () => {
    login("agl1");
    state.greyConnected = true;
    fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => "invalid_grant", json: async () => ({}) });
    await expect(resolveClientLogin("c1", "GOOGLE_GSC")).rejects.toMatchObject({ code: "broken" });
    expect(state.logins.agl1.status).toBe("BROKEN");
    expect(usedRefreshTokens()).toEqual(["agl1-rt"]);
  });

  it("a login of another agency is never used", async () => {
    login("agl1", { agencyId: "agB" });
    state.greyConnected = true;
    await expect(resolveClientLogin("c1", "GOOGLE_GA")).rejects.toBeInstanceOf(ClientLoginError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a login on another OAuth client needs reconnecting: broken", async () => {
    login("agl1", { oauthClientId: "old-client" });
    await expect(resolveClientLogin("c1", "GOOGLE_GA")).rejects.toMatchObject({ code: "broken" });
  });

  it("checkClientLogins checks that login only, per client, with the same answers", async () => {
    login("agl1");
    state.greyConnected = true;
    const out = await checkClientLogins(["c1", "c2"], "GOOGLE_GA");
    expect(out.get("c1")).toEqual({ ok: true, kind: "AGENCY" });
    state.logins.agl1.status = "BROKEN";
    const again = await checkClientLogins(["c1", "c2"], "GOOGLE_GA");
    expect(again.get("c1")).toEqual({ ok: false, code: "broken" });
  });

  it("a data source without agencyLoginId walks as before (client first)", async () => {
    state.clientConnected = true;
    state.greyConnected = true;
    const r = await resolveClientLogin("c2", "GOOGLE_GA");
    expect(r.kind).toBe("CLIENT");
    expect(r.credentialKey).toBe("CLIENT:cc1");
  });
});
