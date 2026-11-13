/**
 * @jest-environment node
 */
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agencies/connections", () => ({ saveConnection: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pushAgencyGbpIds: jest.fn(async () => {}) }));

import { GET as connect } from "@/app/api/integrations/google/connect/route";
import { GET as callback } from "@/app/api/integrations/google/oauth/callback/route";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { saveConnection } from "@/lib/agencies/connections";
import {
  buildAgencyGoogleAuthUrl,
  exchangeAgencyGoogleCode,
  googleClientFor,
  signAgencyGoogleState,
  verifyAgencyGoogleState,
} from "../google-oauth";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const save = saveConnection as jest.Mock;
const fetchMock = jest.fn();
const ENV = { ...process.env };
const STATE = { agencyId: "a1", service: "GOOGLE_GBP" as const, userId: "u1" };

function as(role: string, id = "u1") {
  (auth as jest.Mock).mockResolvedValue({ user: { id } });
  db.user.findUnique.mockResolvedValue({ role });
}

function tokenResponse(body: Record<string, unknown>, status = 200) {
  fetchMock.mockResolvedValueOnce({
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  });
}

const cb = (state: string) =>
  callback(new Request(`https://app.test/api/integrations/google/oauth/callback?code=c&state=${encodeURIComponent(state)}`) as never);

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.AUTH_SECRET = "secret";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test";
  process.env.GOOGLE_GBP_CLIENT_ID = "gbp-id";
  process.env.GOOGLE_GBP_CLIENT_SECRET = "gbp-secret";
  process.env.GOOGLE_ADS_CLIENT_ID = "ads-id";
  process.env.GOOGLE_ADS_CLIENT_SECRET = "ads-secret";
  delete process.env.GOOGLE_AGENCY_GBP_CLIENT_ID;
  delete process.env.GOOGLE_AGENCY_GBP_CLIENT_SECRET;
  delete process.env.GOOGLE_AGENCY_ADS_CLIENT_ID;
  delete process.env.GOOGLE_AGENCY_ADS_CLIENT_SECRET;
  as("ADMIN");
  db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL" });
});
afterAll(() => {
  process.env = ENV;
});

describe("auth URL", () => {
  it("asks for offline access and a fresh consent, with the service's client and scope", () => {
    const gbp = new URL(buildAgencyGoogleAuthUrl("GOOGLE_GBP", "st"));
    expect(gbp.searchParams.get("client_id")).toBe("gbp-id");
    expect(gbp.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/business.manage");
    expect(gbp.searchParams.get("access_type")).toBe("offline");
    expect(gbp.searchParams.get("prompt")).toBe("consent");
    expect(gbp.searchParams.get("redirect_uri")).toBe("https://app.test/api/integrations/google/oauth/callback");
    const ads = new URL(buildAgencyGoogleAuthUrl("GOOGLE_ADS", "st"));
    expect(ads.searchParams.get("client_id")).toBe("ads-id");
    expect(ads.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/adwords");
  });

  it("uses the agency web client when set, since a desktop client can't take a redirect URI", () => {
    process.env.GOOGLE_AGENCY_GBP_CLIENT_ID = "agency-gbp-web";
    process.env.GOOGLE_AGENCY_GBP_CLIENT_SECRET = "agency-gbp-secret";
    expect(googleClientFor("GOOGLE_GBP")).toEqual({ id: "agency-gbp-web", secret: "agency-gbp-secret" });
    expect(googleClientFor("GOOGLE_ADS")).toEqual({ id: "ads-id", secret: "ads-secret" });
  });

  it("ignores a half-set agency client", () => {
    process.env.GOOGLE_AGENCY_GBP_CLIENT_ID = "agency-gbp-web";
    expect(googleClientFor("GOOGLE_GBP")).toEqual({ id: "gbp-id", secret: "gbp-secret" });
  });
});

describe("state", () => {
  it("round-trips", () => {
    const v = verifyAgencyGoogleState(signAgencyGoogleState({ ...STATE, managerCustomerId: "999" }));
    expect(v).toEqual({ ...STATE, managerCustomerId: "999" });
  });

  it("rejects a tampered state", () => {
    expect(verifyAgencyGoogleState(signAgencyGoogleState(STATE) + "x")).toBeNull();
  });

  it("rejects an expired state", () => {
    const old = signAgencyGoogleState(STATE, Date.now() - 11 * 60_000);
    expect(verifyAgencyGoogleState(old)).toBeNull();
  });
});

describe("exchange", () => {
  it("throws when Google returns no refresh token, so nothing is saved", async () => {
    tokenResponse({ access_token: "at" });
    await expect(exchangeAgencyGoogleCode("GOOGLE_GBP", "c")).rejects.toThrow();
  });
});

describe("connect route", () => {
  const go = (q: string) => connect(new Request(`https://app.test/api/integrations/google/connect?${q}`) as never);

  it("refuses a CLIENT", async () => {
    as("CLIENT");
    expect((await go("agencyId=a1&service=GOOGLE_GBP")).status).toBe(403);
  });

  it("refuses an unknown service", async () => {
    expect((await go("agencyId=a1&service=NOPE")).status).toBe(400);
  });

  it("refuses the house agency", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "h", kind: "HOUSE" });
    expect((await go("agencyId=h&service=GOOGLE_GBP")).status).toBe(400);
  });

  it("requires a manager account id for Google Ads", async () => {
    expect((await go("agencyId=a1&service=GOOGLE_ADS")).status).toBe(400);
  });

  it("cleans the manager id to digits and carries it in the state", async () => {
    const res = await go("agencyId=a1&service=GOOGLE_ADS&managerCustomerId=439-351-0294");
    const url = new URL(res.headers.get("location")!);
    expect(verifyAgencyGoogleState(url.searchParams.get("state")!)?.managerCustomerId).toBe("4393510294");
  });
});

describe("callback route", () => {
  it("saves the token for the agency in the state", async () => {
    tokenResponse({ refresh_token: "rt", access_token: "at" });
    tokenResponse({ accounts: [{ accountName: "Kogan" }] });
    const res = await cb(signAgencyGoogleState(STATE));
    expect(save).toHaveBeenCalledWith("a1", "GOOGLE_GBP", { refreshToken: "rt" }, "Kogan");
    expect(res.headers.get("location")).toContain("/admin/agencies/a1?google=connected");
  });

  it("stores the manager id for Google Ads", async () => {
    tokenResponse({ refresh_token: "rt", access_token: "at" });
    await cb(signAgencyGoogleState({ ...STATE, service: "GOOGLE_ADS", managerCustomerId: "999" }));
    expect(save).toHaveBeenCalledWith(
      "a1",
      "GOOGLE_ADS",
      { refreshToken: "rt", managerCustomerId: "999" },
      "Manager account 999",
    );
  });

  it("refuses a state started by a different user", async () => {
    as("ADMIN", "someone-else");
    const res = await cb(signAgencyGoogleState(STATE));
    expect(save).not.toHaveBeenCalled();
    expect(res.status).toBe(403);
  });

  it("refuses a bad state", async () => {
    const res = await cb("nope");
    expect(save).not.toHaveBeenCalled();
    expect(res.status).toBe(400);
  });

  it("refuses the house agency", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "HOUSE" });
    await cb(signAgencyGoogleState(STATE));
    expect(save).not.toHaveBeenCalled();
  });

  it("saves nothing when Google gives no refresh token, and says so", async () => {
    tokenResponse({ access_token: "at" });
    const res = await cb(signAgencyGoogleState(STATE));
    expect(save).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toContain("google=error");
  });

  it("still saves when the label lookup fails", async () => {
    tokenResponse({ refresh_token: "rt", access_token: "at" });
    tokenResponse({}, 500);
    await cb(signAgencyGoogleState(STATE));
    expect(save).toHaveBeenCalledWith("a1", "GOOGLE_GBP", { refreshToken: "rt" }, null);
  });
});
