/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findMany: jest.fn() },
    agency: { findUnique: jest.fn(async () => ({ kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa"] })) },
    // These cases are about the agency's own login (grey-account fallback: platform/google-resolver.test).
    agencyConnection: { findUnique: jest.fn(async () => ({ status: "CONNECTED", oauthClientId: "plat-id" })) },
  },
}));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));
jest.mock("@/lib/agencies/connections", () => {
  class AgencyConnectionError extends Error {
    constructor(
      public service: string,
      public agencyName: string | null,
    ) {
      super("no connection");
    }
  }
  return {
    AgencyConnectionError,
    getConnectionSecrets: jest.fn(),
    markConnectionBroken: jest.fn(async () => true),
  };
});

import {
  AgencyConnectionError,
  getConnectionSecrets,
  markConnectionBroken,
} from "@/lib/agencies/connections";
import { notifyDiscord } from "@/lib/notifications/discord";
import {
  agencyManagerId,
  clearAgencyGoogleCache,
  getAgencyGoogleToken,
} from "../google";

const secrets = getConnectionSecrets as jest.Mock;
const fetchMock = jest.fn();
const ENV = { ...process.env };

function tokenOk(token = "tok") {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ access_token: token, expires_in: 3600 }),
    text: async () => "",
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  clearAgencyGoogleCache();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  secrets.mockResolvedValue({ refreshToken: "rt", managerCustomerId: "999" });
});
afterAll(() => {
  process.env = ENV;
});

// The id → client lookup moved to ClientDataSourceId (B3): platform/__tests__/data-source-ids.test.ts.

describe("getAgencyGoogleToken", () => {
  it("refreshes with the platform OAuth client (no server-setting client)", async () => {
    process.env.GOOGLE_ADS_CLIENT_ID = "ads-id";
    process.env.GOOGLE_ADS_CLIENT_SECRET = "ads-secret";
    tokenOk();
    await getAgencyGoogleToken("a1", "GOOGLE_ADS");
    const body = fetchMock.mock.calls[0][1].body as URLSearchParams;
    expect(body.get("client_id")).toBe("plat-id");
    expect(body.get("refresh_token")).toBe("rt");
  });

  it("caches a token per agency and service", async () => {
    tokenOk("one");
    expect(await getAgencyGoogleToken("a1", "GOOGLE_GBP")).toBe("one");
    expect(await getAgencyGoogleToken("a1", "GOOGLE_GBP")).toBe("one");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    tokenOk("two");
    expect(await getAgencyGoogleToken("a2", "GOOGLE_GBP")).toBe("two");
    tokenOk("three");
    expect(await getAgencyGoogleToken("a1", "GOOGLE_ADS")).toBe("three");
  });

  it("invalid_grant marks the connection broken, alerts once and throws AgencyConnectionError", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' });
    await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toBeInstanceOf(AgencyConnectionError);
    expect(markConnectionBroken).toHaveBeenCalledWith("a1", "GOOGLE_GBP", expect.any(String));
    expect(notifyDiscord).toHaveBeenCalledTimes(1);
    (markConnectionBroken as jest.Mock).mockResolvedValueOnce(false);
    await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toBeInstanceOf(AgencyConnectionError);
    expect(notifyDiscord).toHaveBeenCalledTimes(1);
  });

  it("a broken connection fails without calling Google", async () => {
    secrets.mockRejectedValue(new AgencyConnectionError("GOOGLE_GBP", "K"));
    await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toBeInstanceOf(AgencyConnectionError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a passing server error doesn't mark it broken", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, text: async () => "oops" });
    await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toThrow();
    expect(markConnectionBroken).not.toHaveBeenCalled();
  });

  it("never puts the token in an error message", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, text: async () => "oops rt" });
    const err = await getAgencyGoogleToken("a1", "GOOGLE_GBP").catch((e) => e);
    expect(err.message).not.toContain("rt");
  });
});

it("agencyManagerId reads the agency's manager account", async () => {
  expect(await agencyManagerId("a1")).toBe("999");
});
