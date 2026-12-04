/**
 * @jest-environment node
 */
// GBP signs in through its own OAuth client (PLATFORM_GBP_CLIENT_*, the Cloud
// project with Business Profile API access) when one is set; every other Google
// service stays on the platform client. Jom, 2026-12-05.
import {
  buildAgencyGoogleAuthUrl,
  buildClientGoogleAuthUrl,
  buildReportingLoginAuthUrl,
  exchangeAgencyGoogleCode,
  exchangeClientGoogleCode,
  googleClientFor,
  googleReconnectNeeded,
  oauthClientFor,
} from "../google-oauth";

const ENV = { ...process.env };
const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.AUTH_SECRET = "secret";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test";
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  process.env.PLATFORM_GBP_CLIENT_ID = "gbp-id";
  process.env.PLATFORM_GBP_CLIENT_SECRET = "gbp-secret";
});
afterAll(() => {
  process.env = ENV;
});

function grantResponse() {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ refresh_token: "rt", access_token: "at" }),
    text: async () => "",
  });
}

const clientIdOf = (url: string) => new URL(url).searchParams.get("client_id");
const sentClientId = () => new URLSearchParams(fetchMock.mock.calls[0][1].body as URLSearchParams).get("client_id");

describe("which OAuth client", () => {
  it("GBP uses the GBP client; every other service the platform client", () => {
    expect(oauthClientFor("GOOGLE_GBP")).toEqual({ id: "gbp-id", secret: "gbp-secret" });
    expect(googleClientFor("GOOGLE_GBP")).toEqual({ id: "gbp-id", secret: "gbp-secret" });
    for (const s of ["GOOGLE_ADS", "GOOGLE_GMAIL", "GOOGLE_DRIVE", "GOOGLE_GA", "GOOGLE_GSC"]) {
      expect(oauthClientFor(s)).toEqual({ id: "plat-id", secret: "plat-secret" });
    }
  });

  it("no GBP client set: GBP stays on the platform client", () => {
    delete process.env.PLATFORM_GBP_CLIENT_ID;
    expect(oauthClientFor("GOOGLE_GBP")).toEqual({ id: "plat-id", secret: "plat-secret" });
  });

  it("a half-set GBP client (no secret) is ignored", () => {
    delete process.env.PLATFORM_GBP_CLIENT_SECRET;
    expect(oauthClientFor("GOOGLE_GBP")).toEqual({ id: "plat-id", secret: "plat-secret" });
  });
});

describe("sign-in URLs", () => {
  it("an agency's GBP sign-in goes through the GBP client, Ads through the platform client", () => {
    expect(clientIdOf(buildAgencyGoogleAuthUrl("GOOGLE_GBP", "st"))).toBe("gbp-id");
    expect(clientIdOf(buildAgencyGoogleAuthUrl("GOOGLE_ADS", "st"))).toBe("plat-id");
  });

  it("a client's own GBP sign-in link goes through the GBP client, GA through the platform client", () => {
    expect(clientIdOf(buildClientGoogleAuthUrl("GOOGLE_GBP", "st"))).toBe("gbp-id");
    expect(clientIdOf(buildClientGoogleAuthUrl("GOOGLE_GA", "st"))).toBe("plat-id");
  });

  it("the agency reporting login (one grant for every service) stays on the platform client", () => {
    expect(clientIdOf(buildReportingLoginAuthUrl("st"))).toBe("plat-id");
  });
});

describe("code exchange", () => {
  it("an agency GBP code is exchanged on the GBP client and records it", async () => {
    grantResponse();
    const grant = await exchangeAgencyGoogleCode("GOOGLE_GBP", "code");
    expect(sentClientId()).toBe("gbp-id");
    expect(grant.oauthClientId).toBe("gbp-id");
  });

  it("an agency Drive code stays on the platform client", async () => {
    grantResponse();
    const grant = await exchangeAgencyGoogleCode("GOOGLE_DRIVE", "code");
    expect(sentClientId()).toBe("plat-id");
    expect(grant.oauthClientId).toBe("plat-id");
  });

  it("a client's GBP code is exchanged on the GBP client", async () => {
    grantResponse();
    const grant = await exchangeClientGoogleCode("GOOGLE_GBP", "code");
    expect(sentClientId()).toBe("gbp-id");
    expect(grant.oauthClientId).toBe("gbp-id");
  });
});

describe("reconnect needed", () => {
  it("a GBP grant on the GBP client is fine; one on the platform client needs a reconnect", () => {
    expect(googleReconnectNeeded("GOOGLE_GBP", "gbp-id")).toBe(false);
    expect(googleReconnectNeeded("GOOGLE_GBP", "plat-id")).toBe(true);
  });

  it("other services still accept only the platform client", () => {
    expect(googleReconnectNeeded("GOOGLE_ADS", "plat-id")).toBe(false);
    expect(googleReconnectNeeded("GOOGLE_ADS", "gbp-id")).toBe(true);
  });

  it("without a GBP client, a GBP grant on the platform client is fine (unchanged)", () => {
    delete process.env.PLATFORM_GBP_CLIENT_ID;
    expect(googleReconnectNeeded("GOOGLE_GBP", "plat-id")).toBe(false);
  });
});
