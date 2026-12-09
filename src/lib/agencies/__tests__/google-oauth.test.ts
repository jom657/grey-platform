/**
 * @jest-environment node
 */
jest.mock("@/lib/auth", () => ({
  auth: jest.fn(),
  agencyAuth: jest.fn(() => Promise.resolve(null)),
  portalAuth: jest.fn(() => Promise.resolve(null)),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    // The mailbox guard (E2 review): one transaction under an advisory lock.
    $queryRaw: jest.fn(async () => [{}]),
    $transaction: jest.fn(async (arg: unknown) =>
      typeof arg === "function"
        ? (arg as (tx: unknown) => unknown)(jest.requireMock("@/lib/prisma").default)
        : Promise.all(arg as unknown[]),
    ),
    user: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn() },
    // The one-mailbox guard (E2 review) reads these.
    agencyConnection: { findMany: jest.fn() },
    platformConnection: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/agencies/connections", () => ({ saveConnection: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pushAgencyGbpIds: jest.fn(async () => {}) }));
jest.mock("@/lib/platform-health/after-fix", () => ({
  ...jest.requireActual("@/lib/platform-health/after-fix"),
  reconcileAfterFix: jest.fn(async () => {}),
}));

import { GET as connect } from "@/app/api/integrations/google/connect/route";
import { GET as callback } from "@/app/api/integrations/google/oauth/callback/route";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { saveConnection } from "@/lib/agencies/connections";
import { reconcileAfterFix } from "@/lib/platform-health/after-fix";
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
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  as("ADMIN");
  db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL" });
  gmailRows = [];
  greyEmail = null;
  db.agencyConnection.findMany.mockImplementation(
    async ({ where }: { where: { agencyId: { not: string }; label: { equals: string } } }) =>
      gmailRows.filter((r) => r.agencyId !== where.agencyId.not && r.label.toLowerCase() === where.label.equals.toLowerCase()),
  );
  db.platformConnection.findMany.mockImplementation(async ({ where }: { where: { accountEmail: { equals: string } } }) =>
    greyEmail && greyEmail.toLowerCase() === where.accountEmail.equals.toLowerCase() ? [{ id: "grey" }] : [],
  );
});
let gmailRows: { agencyId: string; label: string }[] = [];
let greyEmail: string | null = null;
afterAll(() => {
  process.env = ENV;
});

describe("auth URL", () => {
  it("asks for offline access and a fresh consent, with the service's client and scope", () => {
    const gbp = new URL(buildAgencyGoogleAuthUrl("GOOGLE_GBP", "st"));
    expect(gbp.searchParams.get("client_id")).toBe("plat-id");
    expect(gbp.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/business.manage");
    expect(gbp.searchParams.get("access_type")).toBe("offline");
    expect(gbp.searchParams.get("prompt")).toBe("consent");
    expect(gbp.searchParams.get("redirect_uri")).toBe("https://app.test/api/integrations/google/oauth/callback");
    const ads = new URL(buildAgencyGoogleAuthUrl("GOOGLE_ADS", "st"));
    expect(ads.searchParams.get("client_id")).toBe("plat-id");
    expect(ads.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/adwords");
  });

  it("Gmail and Drive sign-ins also ask for the address", () => {
    const gmail = new URL(buildAgencyGoogleAuthUrl("GOOGLE_GMAIL", "st")).searchParams.get("scope")!;
    expect(gmail.split(" ")).toEqual(expect.arrayContaining(["openid", "email", "https://www.googleapis.com/auth/gmail.send"]));
    const drive = new URL(buildAgencyGoogleAuthUrl("GOOGLE_DRIVE", "st")).searchParams.get("scope")!;
    expect(drive.split(" ")).toEqual(expect.arrayContaining(["email", "https://www.googleapis.com/auth/drive.file"]));
  });

  it("every agency sign-in uses the platform OAuth client; Magnet's old env clients are ignored", () => {
    process.env.GOOGLE_AGENCY_GBP_CLIENT_ID = "agency-gbp-web";
    process.env.GOOGLE_AGENCY_GBP_CLIENT_SECRET = "agency-gbp-secret";
    process.env.GOOGLE_GBP_CLIENT_ID = "gbp-id";
    process.env.GOOGLE_GBP_CLIENT_SECRET = "gbp-secret";
    for (const s of ["GOOGLE_GBP", "GOOGLE_ADS", "GOOGLE_GMAIL", "GOOGLE_DRIVE"] as const) {
      expect(googleClientFor(s)).toEqual({ id: "plat-id", secret: "plat-secret" });
    }
  });

  it("no platform client → sign-in refused (null), never an env client", () => {
    delete process.env.PLATFORM_GOOGLE_CLIENT_ID;
    process.env.GOOGLE_GBP_CLIENT_ID = "gbp-id";
    process.env.GOOGLE_GBP_CLIENT_SECRET = "gbp-secret";
    expect(googleClientFor("GOOGLE_GBP")).toBeNull();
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

  it("the house agency (Magnet) connects its own login like any agency", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "agency_magnet", kind: "HOUSE" });
    const res = await go("agencyId=agency_magnet&service=GOOGLE_GMAIL");
    expect(new URL(res.headers.get("location")!).host).toBe("accounts.google.com");
  });

  it("a white-label agency can connect its own Drive (rule 1)", async () => {
    const res = await go("agencyId=a1&service=GOOGLE_DRIVE");
    expect(new URL(res.headers.get("location")!).host).toBe("accounts.google.com");
  });

  it("the house agency (Magnet) can connect its own Drive", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "agency_magnet", kind: "HOUSE" });
    const res = await go("agencyId=agency_magnet&service=GOOGLE_DRIVE");
    expect(new URL(res.headers.get("location")!).host).toBe("accounts.google.com");
  });

  it("a white-label agency can still connect its own Gmail", async () => {
    const res = await go("agencyId=a1&service=GOOGLE_GMAIL");
    expect(new URL(res.headers.get("location")!).host).toBe("accounts.google.com");
  });

  it("refuses an unknown agency", async () => {
    db.agency.findUnique.mockResolvedValue(null);
    expect((await go("agencyId=zz&service=GOOGLE_GBP")).status).toBe(400);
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
    expect(save).toHaveBeenCalledWith("a1", "GOOGLE_GBP", { refreshToken: "rt" }, "Kogan", "plat-id");
    expect(res.headers.get("location")).toContain("/admin/agencies/a1?google=connected");
  });

  it("a reconnect re-checks the agency's health problems at once (final review I3)", async () => {
    tokenResponse({ refresh_token: "rt", access_token: "at" });
    tokenResponse({ accounts: [] });
    await cb(signAgencyGoogleState(STATE));
    expect(reconcileAfterFix).toHaveBeenCalledWith([
      { part: "logins", agencyId: "a1" },
      { part: "senders", agencyId: "a1" },
      { part: "analytics", agencyId: "a1" },
    ]);
  });

  it("stores the manager id for Google Ads", async () => {
    tokenResponse({ refresh_token: "rt", access_token: "at" });
    await cb(signAgencyGoogleState({ ...STATE, service: "GOOGLE_ADS", managerCustomerId: "999" }));
    expect(save).toHaveBeenCalledWith(
      "a1",
      "GOOGLE_ADS",
      { refreshToken: "rt", managerCustomerId: "999" },
      "Manager account 999",
      "plat-id",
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

  it("saves the house agency's (Magnet's) own login like any agency's", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "agency_magnet", kind: "HOUSE" });
    tokenResponse({ refresh_token: "rt", access_token: "at" });
    tokenResponse({ accounts: [{ accountName: "Magnet GBP" }] });
    as("ADMIN");
    await cb(signAgencyGoogleState({ ...STATE, agencyId: "agency_magnet" }));
    expect(save).toHaveBeenCalledWith("agency_magnet", "GOOGLE_GBP", { refreshToken: "rt" }, "Magnet GBP", "plat-id");
  });

  it("stores a Gmail login with the signed-in address (from the id_token)", async () => {
    const idToken = `h.${Buffer.from(JSON.stringify({ email: "Info@Magnet.test", email_verified: true })).toString("base64url")}.s`;
    tokenResponse({ refresh_token: "rt", access_token: "at", id_token: idToken });
    await cb(signAgencyGoogleState({ ...STATE, service: "GOOGLE_GMAIL" }));
    expect(save).toHaveBeenCalledWith("a1", "GOOGLE_GMAIL", { refreshToken: "rt", accountEmail: "info@magnet.test" }, "info@magnet.test", "plat-id", expect.anything());
  });

  it("saves a white-label agency's own Drive login", async () => {
    const idToken = `h.${Buffer.from(JSON.stringify({ email: "drive@agency.test" })).toString("base64url")}.s`;
    tokenResponse({ refresh_token: "rt", access_token: "at", id_token: idToken });
    await cb(signAgencyGoogleState({ ...STATE, service: "GOOGLE_DRIVE" }));
    expect(save).toHaveBeenCalledWith("a1", "GOOGLE_DRIVE", { refreshToken: "rt", accountEmail: "drive@agency.test" }, "drive@agency.test", "plat-id");
  });

  it("saves the house agency's own Drive login", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "agency_magnet", kind: "HOUSE" });
    const idToken = `h.${Buffer.from(JSON.stringify({ email: "drive@magnet.test" })).toString("base64url")}.s`;
    tokenResponse({ refresh_token: "rt", access_token: "at", id_token: idToken });
    await cb(signAgencyGoogleState({ ...STATE, agencyId: "agency_magnet", service: "GOOGLE_DRIVE" }));
    expect(save).toHaveBeenCalledWith("agency_magnet", "GOOGLE_DRIVE", { refreshToken: "rt", accountEmail: "drive@magnet.test" }, "drive@magnet.test", "plat-id");
  });

  it("saves no Gmail login when Google gives no address", async () => {
    tokenResponse({ refresh_token: "rt", access_token: "at" });
    const res = await cb(signAgencyGoogleState({ ...STATE, service: "GOOGLE_GMAIL" }));
    expect(save).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toContain("google=error");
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
    expect(save).toHaveBeenCalledWith("a1", "GOOGLE_GBP", { refreshToken: "rt" }, null, "plat-id");
  });
});

describe("one mailbox per sender (E2 review)", () => {
  const gmailLogin = (email: string) => {
    const idToken = `h.${Buffer.from(JSON.stringify({ email, email_verified: true })).toString("base64url")}.s`;
    tokenResponse({ refresh_token: "rt", access_token: "at", id_token: idToken });
  };

  it("refuses a Gmail address that is already another agency's mailbox (any case)", async () => {
    gmailRows = [{ agencyId: "agency_magnet", label: "info@magnet.test" }];
    gmailLogin("INFO@Magnet.test");
    const res = await cb(signAgencyGoogleState({ ...STATE, service: "GOOGLE_GMAIL" }));
    expect(save).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toContain("google=error");
  });

  it("refuses the grey account's address as an agency mailbox", async () => {
    greyEmail = "info@team.marketing";
    gmailLogin("Info@Team.Marketing");
    const res = await cb(signAgencyGoogleState({ ...STATE, service: "GOOGLE_GMAIL" }));
    expect(save).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toContain("google=error");
  });

  it("lets an agency reconnect its own mailbox", async () => {
    gmailRows = [{ agencyId: "a1", label: "hello@bravo.test" }];
    gmailLogin("hello@bravo.test");
    await cb(signAgencyGoogleState({ ...STATE, service: "GOOGLE_GMAIL" }));
    expect(save).toHaveBeenCalledWith("a1", "GOOGLE_GMAIL", { refreshToken: "rt", accountEmail: "hello@bravo.test" }, "hello@bravo.test", "plat-id", expect.anything());
  });
});
