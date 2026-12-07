/**
 * @jest-environment node
 */
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
    user: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn() },
    agencyConnection: { findUnique: jest.fn() },
    agencySignInLink: { findUnique: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
  },
}));
jest.mock("@/lib/agencies/connections", () => ({ saveConnection: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pushAgencyGbpIds: jest.fn(async () => {}) }));

import { GET as start } from "@/app/api/integrations/google/link/route";
import { GET as callback } from "@/app/api/integrations/google/oauth/callback/route";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { saveConnection } from "@/lib/agencies/connections";
import { signAgencyGoogleState, verifyAgencyGoogleState, verifyReportingLoginState } from "../google-oauth";
import { createReportingSignInLink, createSignInLink, findOpenSignInLink, hashSignInToken } from "../sign-in-links";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const save = saveConnection as jest.Mock;
const fetchMock = jest.fn();
const ENV = { ...process.env };
const FUTURE = new Date(Date.now() + 86_400_000);

function linkRow(over: Record<string, unknown> = {}) {
  return {
    id: "l1",
    agencyId: "a1",
    service: "GOOGLE_GBP",
    managerCustomerId: null,
    usedAt: null,
    cancelledAt: null,
    expiresAt: FUTURE,
    agency: { name: "Kogan", kind: "WHITE_LABEL" },
    ...over,
  };
}

function google(body: Record<string, unknown>) {
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => body });
}

const linkState = (over: Record<string, string> = {}) =>
  signAgencyGoogleState({ agencyId: "a1", service: "GOOGLE_GBP", userId: "link:l1", ...over } as never);

const cb = (state: string) =>
  callback(new Request(`https://app.test/api/integrations/google/oauth/callback?code=c&state=${encodeURIComponent(state)}`) as never);

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.AUTH_SECRET = "secret";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test";
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  // Nobody is signed in to MagnetOS: the agency only has the link.
  (auth as jest.Mock).mockResolvedValue(null);
  db.agencySignInLink.findUnique.mockResolvedValue(linkRow());
  db.agencySignInLink.updateMany.mockResolvedValue({ count: 1 });
  db.agencyConnection.findUnique.mockResolvedValue(null);
});
afterAll(() => {
  process.env = ENV;
});

describe("createSignInLink", () => {
  it("stores only the token's hash and cancels older open links", async () => {
    const { token } = await createSignInLink({ agencyId: "a1", service: "GOOGLE_GBP", createdById: "u1" });
    const data = db.agencySignInLink.create.mock.calls[0][0].data;
    expect(data.tokenHash).toBe(hashSignInToken(token));
    expect(JSON.stringify(data)).not.toContain(token);
    expect(db.agencySignInLink.updateMany.mock.calls[0][0].where).toEqual({
      agencyId: "a1",
      clientAccountId: null,
      service: "GOOGLE_GBP",
      usedAt: null,
      cancelledAt: null,
    });
  });
});

describe("createReportingSignInLink", () => {
  it("stores only the hash, as an agency link for the reporting login, and cancels the agency's older one", async () => {
    const { token } = await createReportingSignInLink({ agencyId: "a1", createdById: "u1" });
    const data = db.agencySignInLink.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ agencyId: "a1", service: "REPORTING", tokenHash: hashSignInToken(token) });
    expect(data.clientAccountId).toBeUndefined();
    expect(JSON.stringify(data)).not.toContain(token);
    expect(db.agencySignInLink.updateMany.mock.calls[0][0].where).toEqual({
      agencyId: "a1",
      clientAccountId: null,
      service: "REPORTING",
      usedAt: null,
      cancelledAt: null,
    });
  });

  it("an open reporting link reads back as the agency's", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(linkRow({ service: "REPORTING" }));
    expect(await findOpenSignInLink("tok")).toMatchObject({ kind: "agency", service: "REPORTING", agencyId: "a1" });
  });
});

describe("link start route", () => {
  const go = (t: string) => start(new Request(`https://app.test/api/integrations/google/link?t=${t}`) as never);

  it("sends an open link to Google with a state naming the link", async () => {
    const res = await go("tok");
    const url = new URL(res.headers.get("location")!);
    expect(url.host).toBe("accounts.google.com");
    expect(verifyAgencyGoogleState(url.searchParams.get("state")!)?.userId).toBe("link:l1");
  });

  it("refuses a used link", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(linkRow({ usedAt: new Date() }));
    expect((await go("tok")).headers.get("location")).toContain("/connect/google/done?r=expired");
  });

  it("refuses an expired link", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(linkRow({ expiresAt: new Date(Date.now() - 1000) }));
    expect((await go("tok")).headers.get("location")).toContain("r=expired");
  });

  it("opens a link for the house agency like any agency's (Magnet is a regular agency)", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(linkRow({ agency: { name: "Magnet", kind: "HOUSE" } }));
    expect(new URL((await go("tok")).headers.get("location")!).host).toBe("accounts.google.com");
  });

  it("sends a reporting link to Google with a reporting state that names the link", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(linkRow({ service: "REPORTING" }));
    const url = new URL((await go("tok")).headers.get("location")!);
    expect(url.host).toBe("accounts.google.com");
    expect(url.searchParams.get("scope")).toContain("analytics.readonly");
    expect(verifyReportingLoginState(url.searchParams.get("state")!)).toEqual({ agencyId: "a1", userId: "link:l1", host: "link" });
  });

  it("won't replace a working login", async () => {
    db.agencyConnection.findUnique.mockResolvedValue({ status: "CONNECTED", oauthClientId: "plat-id" });
    expect((await go("tok")).headers.get("location")).toContain("r=already");
  });
});

describe("callback from a link", () => {
  it("saves the agency's login without a MagnetOS session and uses the link up", async () => {
    google({ refresh_token: "rt", access_token: "at" });
    google({ accounts: [{ accountName: "Kogan GBP" }] });
    const res = await cb(linkState());
    expect(db.agencySignInLink.updateMany).toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith("a1", "GOOGLE_GBP", { refreshToken: "rt" }, "Kogan GBP", "plat-id");
    expect(res.headers.get("location")).toContain("/connect/google/done?r=connected");
  });

  it("can replace a broken login", async () => {
    db.agencyConnection.findUnique.mockResolvedValue({ status: "BROKEN" });
    google({ refresh_token: "rt", access_token: "at" });
    google({});
    await cb(linkState());
    expect(save).toHaveBeenCalled();
  });

  it("uses the manager id stored on the link for Google Ads", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(linkRow({ service: "GOOGLE_ADS", managerCustomerId: "999" }));
    google({ refresh_token: "rt", access_token: "at" });
    await cb(linkState({ service: "GOOGLE_ADS", managerCustomerId: "123" }));
    expect(save).toHaveBeenCalledWith("a1", "GOOGLE_ADS", { refreshToken: "rt", managerCustomerId: "999" }, "Manager account 999", "plat-id");
  });

  it("saves nothing when the link was cancelled meanwhile", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(linkRow({ cancelledAt: new Date() }));
    const res = await cb(linkState());
    expect(save).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toContain("r=expired");
  });

  it("saves nothing when another tab used the link first", async () => {
    db.agencySignInLink.updateMany.mockResolvedValue({ count: 0 });
    google({ refresh_token: "rt", access_token: "at" });
    const res = await cb(linkState());
    expect(save).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toContain("r=expired");
  });

  it("saves nothing for a link that belongs to another agency", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(linkRow({ agencyId: "other" }));
    await cb(linkState());
    expect(save).not.toHaveBeenCalled();
  });

  it("won't replace a working login", async () => {
    db.agencyConnection.findUnique.mockResolvedValue({ status: "CONNECTED", oauthClientId: "plat-id" });
    const res = await cb(linkState());
    expect(save).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toContain("r=already");
  });
});
