/**
 * @jest-environment node
 */
// Whose Google login an agency's work uses (every agency, Magnet included, Task
// B0): the agency's own connection → the platform grey account (GBP, Gmail,
// Drive) → fail. There is no server-setting login to fall back to.
jest.mock("@/lib/prisma", () => {
  const db: Record<string, unknown> = {
    agency: { findUnique: jest.fn() },
    agencyConnection: { findUnique: jest.fn(), findMany: jest.fn(async () => []) },
    platformConnection: { findUnique: jest.fn(), updateMany: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
    clientAccount: { findMany: jest.fn(async () => []) },
    // The mailbox guard (E2 review) runs in a transaction under an advisory lock.
    $queryRaw: jest.fn(async () => [{}]),
  };
  db.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(db));
  return { __esModule: true, default: db };
});
jest.mock("@/lib/agents/security/crypto", () => ({
  encryptKey: (s: string) => `enc:${s}`,
  decryptKey: (s: string) => s.replace(/^enc:/, ""),
}));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pullAgencyGbpIds: jest.fn(async () => {}) }));

import prisma from "@/lib/prisma";
import { notifyDiscord } from "@/lib/notifications/discord";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import { clearAgencyGoogleCache, getAgencyGoogleToken, resolveAgencyGoogle } from "@/lib/agencies/google";
import { hasWorkingGoogle } from "@/lib/agencies/sign-in-links";
import {
  PlatformConnectionError,
  getPlatformConnection,
  savePlatformConnection,
  PlatformMailboxTakenError,
} from "@/lib/platform/connections";
import { clearPlatformGoogleCache, getPlatformGoogleToken } from "@/lib/platform/google";

const agencyFind = prisma.agency.findUnique as jest.Mock;
const ownFind = prisma.agencyConnection.findUnique as jest.Mock;
const platFind = prisma.platformConnection.findUnique as jest.Mock;
const platUpdateMany = prisma.platformConnection.updateMany as jest.Mock;
const platUpsert = prisma.platformConnection.upsert as jest.Mock;
const fetchMock = jest.fn();
const ENV = { ...process.env };

const enc = (o: object) => `enc:${JSON.stringify(o)}`;

/** Own-connection rows by service. findUnique is used both with and without secrets. */
function own(rows: Record<string, "CONNECTED" | "BROKEN">) {
  ownFind.mockImplementation(async ({ where }: { where: { agencyId_service: { service: string } } }) => {
    const status = rows[where.agencyId_service.service];
    return status
      ? { status, oauthClientId: "plat-id", secretsEnc: enc({ refreshToken: "own-rt", managerCustomerId: "999" }), agency: { name: "Canary A" } }
      : null;
  });
}

function platform(status: "CONNECTED" | "BROKEN" | null) {
  platFind.mockResolvedValue(
    status ? { status, secretsEnc: enc({ refreshToken: "plat-rt" }), accountEmail: "info@team.marketing" } : null,
  );
}

function tokenOk(token: string) {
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
  clearPlatformGoogleCache();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  agencyFind.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa"] });
  platUpdateMany.mockResolvedValue({ count: 1 });
});
afterAll(() => {
  process.env = ENV;
});

const refreshBody = (i: number) => fetchMock.mock.calls[i][1].body as URLSearchParams;

describe("getAgencyGoogleToken resolution order", () => {
  it("uses the agency's own CONNECTED GBP login and never the platform's", async () => {
    own({ GOOGLE_GBP: "CONNECTED" });
    platform("CONNECTED");
    tokenOk("own-token");
    expect(await getAgencyGoogleToken("a1", "GOOGLE_GBP")).toBe("own-token");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refreshBody(0).get("refresh_token")).toBe("own-rt");
    expect(platFind).not.toHaveBeenCalled();
  });

  it("falls back to the platform grey account when the agency has no own GBP row", async () => {
    own({});
    platform("CONNECTED");
    tokenOk("plat-token");
    expect(await getAgencyGoogleToken("a1", "GOOGLE_GBP")).toBe("plat-token");
    expect(refreshBody(0).get("client_id")).toBe("plat-id");
    expect(refreshBody(0).get("refresh_token")).toBe("plat-rt");
  });

  it("a BROKEN own login fails with AgencyConnectionError, no platform fallback", async () => {
    own({ GOOGLE_GBP: "BROKEN" });
    platform("CONNECTED");
    await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toBeInstanceOf(AgencyConnectionError);
    expect(platFind).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("GOOGLE_ADS with no own row and no grey Ads manager fails with AgencyConnectionError (B2)", async () => {
    own({});
    platform("CONNECTED"); // the grey grant, but no managerCustomerId on a GOOGLE_ADS row
    await expect(getAgencyGoogleToken("a1", "GOOGLE_ADS")).rejects.toBeInstanceOf(AgencyConnectionError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("GOOGLE_ADS with no own row uses the grey Ads manager account when it's set up (B2)", async () => {
    own({});
    platFind.mockImplementation(async ({ where }: { where: { service: string } }) =>
      where.service === "GOOGLE_ADS"
        ? { id: "pc_ads", status: "CONNECTED", secretsEnc: enc({ managerCustomerId: "5550001111" }), accountEmail: null }
        : { id: "pc_g", status: "CONNECTED", secretsEnc: enc({ refreshToken: "plat-rt" }), accountEmail: "info@team.marketing" },
    );
    tokenOk("grey-ads-token");
    expect(await getAgencyGoogleToken("a1", "GOOGLE_ADS")).toBe("grey-ads-token");
    expect(refreshBody(0).get("refresh_token")).toBe("plat-rt");
    const { agencyManagerId } = await import("@/lib/agencies/google");
    expect(await agencyManagerId("a1")).toBe("5550001111");
  });

  it("GOOGLE_ADS with an own row never uses the grey Ads manager", async () => {
    own({ GOOGLE_ADS: "CONNECTED" });
    platform("CONNECTED");
    tokenOk("own-ads-token");
    expect(await getAgencyGoogleToken("a1", "GOOGLE_ADS")).toBe("own-ads-token");
    expect(platFind).not.toHaveBeenCalled();
    const { agencyManagerId } = await import("@/lib/agencies/google");
    expect(await agencyManagerId("a1")).toBe("999");
  });

  it("feature off fails before any token call", async () => {
    agencyFind.mockResolvedValue({ kind: "WHITE_LABEL", features: [] });
    own({});
    platform("CONNECTED");
    await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toBeInstanceOf(AgencyConnectionError);
    expect(ownFind).not.toHaveBeenCalled();
    expect(platFind).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("platform BROKEN and no own row: PlatformConnectionError, env Google never touched (Review Focus 4)", async () => {
    own({});
    platform("BROKEN");
    await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toBeInstanceOf(PlatformConnectionError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("platform grant revoked mid-run: marks BROKEN, alerts once, throws, never uses env Google", async () => {
    own({});
    platform("CONNECTED");
    fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' });
    await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toBeInstanceOf(PlatformConnectionError);
    expect(platUpdateMany).toHaveBeenCalledWith({
      where: { service: "GOOGLE", status: "CONNECTED" },
      data: { status: "BROKEN", lastError: expect.any(String) },
    });
    expect(notifyDiscord).toHaveBeenCalledTimes(1);

    // Already broken: second failure doesn't alert again.
    platUpdateMany.mockResolvedValue({ count: 0 });
    await expect(getPlatformGoogleToken()).rejects.toBeInstanceOf(PlatformConnectionError);
    expect(notifyDiscord).toHaveBeenCalledTimes(1);
  });

  it("GBP API call: cached grey token gets 401, refresh is invalid_grant → PlatformConnectionError, env GBP login never used", async () => {
    const { listLocations } = await import("@/lib/gbp/api");
    own({});
    platform("CONNECTED");
    tokenOk("cached-grey");
    expect(await getPlatformGoogleToken()).toBe("cached-grey");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, text: async () => "expired", json: async () => ({}) });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' });

    await expect(listLocations(true, "a1")).rejects.toBeInstanceOf(PlatformConnectionError);
    expect(platUpdateMany).toHaveBeenCalledTimes(1);
    expect(notifyDiscord).toHaveBeenCalledTimes(1);
    const authHeaders = fetchMock.mock.calls
      .map((c) => (c[1]?.headers as Record<string, string> | undefined)?.Authorization)
      .filter(Boolean);
    expect(authHeaders).toEqual(["Bearer cached-grey"]);
  });

  describe("Magnet (the house agency) resolves like any agency", () => {
    const HOUSE = { kind: "HOUSE", features: [] as string[] };

    it("its own CONNECTED GBP login, with no feature list needed (the house agency has every feature)", async () => {
      agencyFind.mockResolvedValue(HOUSE);
      own({ GOOGLE_GBP: "CONNECTED" });
      platform("CONNECTED");
      tokenOk("magnet-own");
      expect(await getAgencyGoogleToken("agency_magnet", "GOOGLE_GBP")).toBe("magnet-own");
      expect(refreshBody(0).get("refresh_token")).toBe("own-rt");
      expect(refreshBody(0).get("client_id")).toBe("plat-id");
    });

    it("no own GBP row: the grey account", async () => {
      agencyFind.mockResolvedValue(HOUSE);
      own({});
      platform("CONNECTED");
      tokenOk("grey");
      expect(await resolveAgencyGoogle("agency_magnet", "GOOGLE_GBP")).toEqual({
        kind: "GREY",
        accessToken: "grey",
        accountEmail: "info@team.marketing",
      });
    });

    it("no own Ads row: fails (no grey Ads, and no env Ads login)", async () => {
      agencyFind.mockResolvedValue(HOUSE);
      own({});
      platform("CONNECTED");
      await expect(getAgencyGoogleToken("agency_magnet", "GOOGLE_ADS")).rejects.toBeInstanceOf(AgencyConnectionError);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("only ever reads the asked agency's rows (cross-agency)", async () => {
      own({ GOOGLE_GBP: "CONNECTED" });
      tokenOk("b-token");
      await getAgencyGoogleToken("agency_b", "GOOGLE_GBP");
      const agencies = ownFind.mock.calls.map((c) => c[0].where.agencyId_service.agencyId);
      expect(new Set(agencies)).toEqual(new Set(["agency_b"]));
    });
  });

  describe("Gmail and Drive", () => {
    it("own CONNECTED Gmail: AGENCY with the stored address; no feature check", async () => {
      ownFind.mockImplementation(async () => ({
        status: "CONNECTED",
        oauthClientId: "plat-id",
        secretsEnc: enc({ refreshToken: "gm-rt", accountEmail: "info@magnet.test" }),
        agency: { name: "Magnet" },
      }));
      tokenOk("gm");
      expect(await resolveAgencyGoogle("agency_magnet", "GOOGLE_GMAIL")).toEqual({
        kind: "AGENCY",
        accessToken: "gm",
        accountEmail: "info@magnet.test",
      });
      expect(agencyFind).not.toHaveBeenCalled();
    });

    it("no own row: grey for Gmail and Drive", async () => {
      own({});
      platform("CONNECTED");
      tokenOk("grey");
      expect((await resolveAgencyGoogle("a1", "GOOGLE_GMAIL")).kind).toBe("GREY");
      expect((await resolveAgencyGoogle("a1", "GOOGLE_DRIVE")).kind).toBe("GREY");
    });

    it("a BROKEN own Drive fails; it never drops to grey", async () => {
      own({ GOOGLE_DRIVE: "BROKEN" });
      platform("CONNECTED");
      await expect(resolveAgencyGoogle("a1", "GOOGLE_DRIVE")).rejects.toBeInstanceOf(AgencyConnectionError);
      expect(platFind).not.toHaveBeenCalled();
    });
  });

  it("platform client not configured: PlatformConnectionError", async () => {
    delete process.env.PLATFORM_GOOGLE_CLIENT_ID;
    own({});
    platform("CONNECTED");
    await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toBeInstanceOf(PlatformConnectionError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("caches the platform token", async () => {
    own({});
    platform("CONNECTED");
    tokenOk("p1");
    expect(await getPlatformGoogleToken()).toBe("p1");
    expect(await getPlatformGoogleToken()).toBe("p1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("platform connection store", () => {
  it("getPlatformConnection is null unless CONNECTED", async () => {
    platform("BROKEN");
    expect(await getPlatformConnection("GOOGLE")).toBeNull();
    platform(null);
    expect(await getPlatformConnection("GOOGLE")).toBeNull();
    platform("CONNECTED");
    expect(await getPlatformConnection("GOOGLE")).toEqual({ refreshToken: "plat-rt", accountEmail: "info@team.marketing" });
  });

  it("savePlatformConnection encrypts the secrets and resets status", async () => {
    await savePlatformConnection("GOOGLE", { refreshToken: "new-rt" }, "info@team.marketing");
    const arg = platUpsert.mock.calls[0][0];
    expect(arg.where).toEqual({ service: "GOOGLE" });
    expect(arg.create.secretsEnc).toBe(enc({ refreshToken: "new-rt" }));
    expect(arg.update.secretsEnc).toBe(enc({ refreshToken: "new-rt" }));
    expect(arg.update).toMatchObject({ status: "CONNECTED", lastError: null, accountEmail: "info@team.marketing" });
  });
});

describe("hasWorkingGoogle", () => {
  it("is true for GBP when only the platform account is connected", async () => {
    own({});
    platform("CONNECTED");
    expect(await hasWorkingGoogle("a1", "GOOGLE_GBP")).toBe(true);
  });

  it("is false for GBP when the own login is BROKEN, even with the platform connected", async () => {
    own({ GOOGLE_GBP: "BROKEN" });
    platform("CONNECTED");
    expect(await hasWorkingGoogle("a1", "GOOGLE_GBP")).toBe(false);
  });

  it("is false for Ads with only the platform account (no grey Ads manager)", async () => {
    own({});
    platform("CONNECTED");
    platFind.mockImplementation(async ({ where }: { where: { service: string } }) =>
      where.service === "GOOGLE" ? { id: "pc", status: "CONNECTED", secretsEnc: enc({ refreshToken: "plat-rt" }), accountEmail: null } : null,
    );
    expect(await hasWorkingGoogle("a1", "GOOGLE_ADS")).toBe(false);
  });

  // B3 review: it is the resolver's own walk now, so grey Ads counts once the grey
  // Ads manager is set (the old copy always said false for Ads).
  it("is true for Ads on the grey account with the grey Ads manager set", async () => {
    own({});
    platFind.mockImplementation(async ({ where }: { where: { service: string } }) =>
      where.service === "GOOGLE"
        ? { id: "pc", status: "CONNECTED", secretsEnc: enc({ refreshToken: "plat-rt" }), accountEmail: null }
        : { id: "pa", status: "CONNECTED", secretsEnc: enc({ managerCustomerId: "5550001111" }), accountEmail: null },
    );
    expect(await hasWorkingGoogle("a1", "GOOGLE_ADS")).toBe(true);
  });

  it("is false when the own login needs a reconnect (made on another OAuth client), never grey", async () => {
    ownFind.mockResolvedValue({ status: "CONNECTED", oauthClientId: "old-magnet-client", secretsEnc: enc({ refreshToken: "x" }), agency: { name: "A" } });
    platform("CONNECTED");
    expect(await hasWorkingGoogle("a1", "GOOGLE_GBP")).toBe(false);
  });
});

describe("platformAccountAllowed", () => {
  it("refuses an agency's own Gmail/Drive address and anything but PLATFORM_GOOGLE_EMAIL when pinned", async () => {
    const { platformAccountAllowed } = await import("@/lib/platform/google");
    (prisma.agencyConnection.findMany as jest.Mock).mockResolvedValue([{ label: "info@magnet.test" }]);
    delete process.env.PLATFORM_GOOGLE_EMAIL;
    expect(await platformAccountAllowed("Info@Magnet.test")).toBe(false);
    expect(await platformAccountAllowed("info@team.marketing")).toBe(true);
    process.env.PLATFORM_GOOGLE_EMAIL = "info@team.marketing";
    expect(await platformAccountAllowed("someone@else.test")).toBe(false);
    expect(await platformAccountAllowed("INFO@team.marketing")).toBe(true);
  });
});

describe("grey account mailbox (E2 review)", () => {
  const agencyGmail = prisma.agencyConnection.findMany as jest.Mock;

  it("refuses a grey address that is already an agency's Gmail (any case), saving nothing", async () => {
    agencyGmail.mockResolvedValueOnce([{ id: "conn_b" }]);
    await expect(savePlatformConnection("GOOGLE", { refreshToken: "rt" }, "Ops@B.test")).rejects.toBeInstanceOf(PlatformMailboxTakenError);
    expect(platUpsert).not.toHaveBeenCalled();
    expect(agencyGmail.mock.calls[0][0].where).toMatchObject({ service: "GOOGLE_GMAIL", label: { equals: "ops@b.test", mode: "insensitive" } });
  });

  it("checks under the shared mailbox lock, inside the save's transaction", async () => {
    agencyGmail.mockResolvedValueOnce([]);
    await savePlatformConnection("GOOGLE", { refreshToken: "rt" }, "info@team.marketing");
    expect((prisma as unknown as { $queryRaw: jest.Mock }).$queryRaw).toHaveBeenCalled();
    expect((prisma as unknown as { $transaction: jest.Mock }).$transaction).toHaveBeenCalledTimes(1);
    expect(platUpsert).toHaveBeenCalledTimes(1);
  });

  it("the Ads manager row (no address) needs no mailbox check", async () => {
    await savePlatformConnection("GOOGLE_ADS", { managerCustomerId: "123" }, null);
    expect(agencyGmail).not.toHaveBeenCalled();
    expect(platUpsert).toHaveBeenCalledTimes(1);
  });
});
