/**
 * @jest-environment node
 */
// Team email (parity §6.7, Tasks B0/E1): team members and agency staff get mail
// from the grey account in the platform's name only, never an agency's Gmail.
// Client email in the agency's name (pickSender) is in sender-agency.test.ts.
// There is no server-setting Gmail.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findMany: jest.fn() },
    clientAccount: { findMany: jest.fn() },
    client: { findMany: jest.fn() },
    project: { findMany: jest.fn(async () => []) },
    agency: { findUnique: jest.fn(), findFirst: jest.fn() },
  },
}));
jest.mock("@/lib/agencies/recipients", () => ({ findBlockedRecipients: jest.fn(async () => new Set()) }));
jest.mock("@/lib/platform/google", () => ({ getPlatformGoogleAuth: jest.fn() }));
jest.mock("@/lib/platform/connections", () => {
  class PlatformConnectionError extends Error {}
  return { getPlatformConnection: jest.fn(), PlatformConnectionError };
});
jest.mock("@/lib/agencies/google", () => ({ resolveAgencyGoogle: jest.fn() }));
jest.mock("@/lib/agencies/google-oauth", () => ({
  googleClientFor: jest.fn(() => ({ id: "plat-id", secret: "plat-secret" })),
}));

const gmailSend = jest.fn(async () => ({ data: { id: "msg1" } }));
const gmailFactory = jest.fn((opts: { auth: unknown }) => (void opts, { users: { messages: { send: gmailSend } } }));
jest.mock("googleapis", () => {
  class OAuth2 {
    kind = "agency-oauth";
    constructor(
      public id?: string,
      public secret?: string,
    ) {}
    setCredentials() {}
  }
  return { google: { auth: { OAuth2 }, gmail: (opts: { auth: unknown }) => gmailFactory(opts) } };
});
jest.mock("@react-email/components", () => ({ render: jest.fn(async () => "<p>hi</p>") }));

import prisma from "@/lib/prisma";
import { findBlockedRecipients } from "@/lib/agencies/recipients";
import { getPlatformGoogleAuth } from "@/lib/platform/google";
import { PlatformConnectionError, getPlatformConnection } from "@/lib/platform/connections";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { platformSender } from "@/lib/platform/sender";
import { sendEmail, TEAM_EMAIL } from "@/lib/email";
import { resolveAgencyGoogle } from "@/lib/agencies/google";
import { AgencyConnectionError } from "@/lib/agencies/connections";

const userFind = prisma.user.findMany as jest.Mock;
const accountFind = prisma.clientAccount.findMany as jest.Mock;
const agentClientFind = prisma.client.findMany as jest.Mock;
const agencyFind = prisma.agency.findUnique as jest.Mock;
const agencyFirst = prisma.agency.findFirst as jest.Mock;
const wl = findBlockedRecipients as jest.Mock;
const platAuth = getPlatformGoogleAuth as jest.Mock;
const platConn = getPlatformConnection as jest.Mock;
const resolve = resolveAgencyGoogle as jest.Mock;
const el = null as unknown as React.ReactElement;
const ENV = { ...process.env };
const greyAuth = { kind: "grey-oauth" };

const AGENCIES: Record<string, { brandName: string }> = {
  agency_magnet: { brandName: "Magnet Marketing" },
  agency_b: { brandName: "Bravo Digital" },
};
/** Own Gmail logins by agency: an address (CONNECTED), "BROKEN", or absent (grey account). */
let ownGmail: Record<string, string> = {};

/** House-client rows: one HOUSE contact, one CLIENT user on a HOUSE project, one agency owner. */
function seed() {
  accountFind.mockResolvedValue([
    { contactEmail: "Owner@HouseClient.test", ccEmails: ["cc@houseclient.test"], project: { clientEmail: null, clientUsers: [] } },
  ]);
  agentClientFind.mockResolvedValue([{ contactEmail: "updates@houseclient.test", ccEmails: [] }]);
  const users: Record<string, string[]> = { AGENCY: ["owner@agency-a.test"], CLIENT: ["portal@houseclient.test"] };
  userFind.mockImplementation(
    async ({ where }: { where: { role: string; OR: { email: { equals: string } }[] } }) => {
      const asked = where.OR.map((o) => o.email.equals.toLowerCase());
      return (users[where.role] ?? []).filter((e) => asked.includes(e)).map((email) => ({ email }));
    },
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...ENV };
  process.env.OUTBOUND_MODE = "live";
  process.env.PLATFORM_NAME = "Grey Portal";
  wl.mockResolvedValue(new Set());
  seed();
  platAuth.mockResolvedValue(greyAuth);
  platConn.mockResolvedValue({ refreshToken: "rt", accountEmail: "info@team.marketing" });
  ownGmail = {};
  agencyFind.mockImplementation(async ({ where }: { where: { id: string } }) => AGENCIES[where.id] ?? null);
  agencyFirst.mockResolvedValue({ id: "agency_magnet" });
  // Stands in for the one resolver: own login → grey → error.
  resolve.mockImplementation(async (agencyId: string, service: string) => {
    if (service !== "GOOGLE_GMAIL") throw new Error(`unexpected service ${service}`);
    const own = ownGmail[agencyId];
    if (own === "BROKEN") throw new AgencyConnectionError("GOOGLE_GMAIL", null);
    if (own) return { kind: "AGENCY", accessToken: `tok-${agencyId}`, accountEmail: own };
    const grey = await platConn();
    if (!grey) throw new PlatformConnectionError("GOOGLE");
    return { kind: "GREY", accessToken: "grey-tok", accountEmail: grey.accountEmail };
  });
});
afterAll(() => {
  process.env = ENV;
});

/** The From header of the n-th Gmail send. */
function fromOf(i = 0): string {
  const raw = (gmailSend.mock.calls[i] as unknown as [{ requestBody: { raw: string } }])[0].requestBody.raw;
  const text = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString();
  return text.split("\r\n").find((l) => l.startsWith("From:")) ?? "";
}

describe("platformSender", () => {
  it("uses the grey account and the platform brand", async () => {
    expect(await platformSender()).toEqual({ auth: greyAuth, fromEmail: "info@team.marketing", fromName: "Grey Portal" });
  });

  it("is null when the grey account isn't connected", async () => {
    platAuth.mockResolvedValue(null);
    expect(await platformSender()).toBeNull();
  });
});

describe("sendEmail team mail", () => {
  it("platform account not connected: not sent, and no agency Gmail is tried", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    platAuth.mockResolvedValue(null);
    platConn.mockResolvedValue(null);
    const r = await sendEmail({ to: "jom@team.test", subject: "s", react: el, context: TEAM_EMAIL });
    expect(r).toEqual({ success: false, error: "Platform sender not connected", noSender: true });
    expect(resolve).not.toHaveBeenCalled();
    expect(gmailFactory).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("notifications and digests go out as the grey account, never Magnet's Gmail", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    const r = await sendEmail({ to: "jom@team.test", subject: "s", react: el, context: TEAM_EMAIL });
    expect(r.success).toBe(true);
    expect(gmailFactory.mock.calls[0][0].auth).toBe(greyAuth);
    expect(fromOf()).toBe("From: Grey Portal <info@team.marketing>");
    expect(resolve).not.toHaveBeenCalled();
  });

  it("an agency user's sign-in code goes out as the grey account, even for an address that is also a house client", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    const r = await sendEmail({ to: "owner@houseclient.test", subject: "code", react: el, context: TEAM_EMAIL });
    expect(r.success).toBe(true);
    expect(gmailFactory.mock.calls[0][0].auth).toBe(greyAuth);
    expect(fromOf()).toContain("<info@team.marketing>");
    expect(resolve).not.toHaveBeenCalled();
  });

  it("white-label client addresses are still dropped first (agency end clients get nothing)", async () => {
    wl.mockResolvedValue(new Set(["client@agencyclient.test"]));
    const r = await sendEmail({ to: "client@agencyclient.test", subject: "s", react: el, context: TEAM_EMAIL });
    expect(r).toMatchObject({ success: false, blocked: true });
    expect(platAuth).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("OUTBOUND_MODE=off refuses team mail before any sender (or token) is fetched", async () => {
    process.env.OUTBOUND_MODE = "off";
    await expect(sendEmail({ to: "owner@agency-a.test", subject: "s", react: el, context: TEAM_EMAIL })).rejects.toBeInstanceOf(
      OutboundBlockedError,
    );
    expect(platAuth).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });
});
