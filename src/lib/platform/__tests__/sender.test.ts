/**
 * @jest-environment node
 */
// Which Gmail account an email goes out from (parity §6.7, Task B0): mail to
// Magnet's own (HOUSE) clients goes in Magnet's name through its own GOOGLE_GMAIL
// agency connection, else the grey account named Magnet, else not at all; team
// mail goes from the grey account only. There is no server-setting Gmail.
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
jest.mock("@/lib/agencies/recipients", () => ({ findWhiteLabelRecipients: jest.fn(async () => new Set()) }));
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
import { findWhiteLabelRecipients } from "@/lib/agencies/recipients";
import { getPlatformGoogleAuth } from "@/lib/platform/google";
import { PlatformConnectionError, getPlatformConnection } from "@/lib/platform/connections";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { agencySender, houseAgencySender, pickSenderKind, platformSender } from "@/lib/platform/sender";
import { sendEmail } from "@/lib/email";
import { resolveAgencyGoogle } from "@/lib/agencies/google";
import { AgencyConnectionError } from "@/lib/agencies/connections";

const userFind = prisma.user.findMany as jest.Mock;
const accountFind = prisma.clientAccount.findMany as jest.Mock;
const agentClientFind = prisma.client.findMany as jest.Mock;
const agencyFind = prisma.agency.findUnique as jest.Mock;
const agencyFirst = prisma.agency.findFirst as jest.Mock;
const wl = findWhiteLabelRecipients as jest.Mock;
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

describe("pickSenderKind", () => {
  it("team-only recipients → platform", async () => {
    userFind.mockImplementation(async () => []);
    expect(await pickSenderKind(["jom@team.test", "bryce@team.test"])).toBe("platform");
  });

  it("a Magnet (HOUSE) client contact → house (case-insensitive)", async () => {
    expect(await pickSenderKind(["owner@houseclient.test"])).toBe("house");
    expect(await pickSenderKind(["jom@team.test", "UPDATES@houseclient.test"])).toBe("house");
  });

  it("a CLIENT user on a HOUSE project → house", async () => {
    expect(await pickSenderKind(["portal@houseclient.test"])).toBe("house");
  });

  it("an agency user's email → platform", async () => {
    expect(await pickSenderKind(["owner@agency-a.test"])).toBe("platform");
  });

  it("an agency user mixed with a house client → platform (agency mail never shows Magnet)", async () => {
    expect(await pickSenderKind(["owner@houseclient.test", "owner@agency-a.test"])).toBe("platform");
  });

  // A project with no ClientAccount keeps its own agency (Project.agencyId):
  // house only when that agency is the HOUSE one.
  const houseOnly = (where: unknown) => JSON.stringify(where).includes('"agency":{"kind":"HOUSE"}');
  describe("projects not linked to a client account", () => {
    it("a CLIENT user on an unlinked HOUSE project → house", async () => {
      userFind.mockImplementation(async ({ where }: { where: { role: string; clientOf?: unknown } }) =>
        where.role === "CLIENT" && houseOnly(where.clientOf) ? [{ email: "portal@unlinked.test" }] : [],
      );
      expect(await pickSenderKind(["portal@unlinked.test"])).toBe("house");
    });

    it("an unlinked HOUSE project's clientEmail → house; the query is limited to the HOUSE agency", async () => {
      (prisma.project.findMany as jest.Mock).mockImplementation(async ({ where }: { where: object }) =>
        houseOnly(where) && JSON.stringify(where).includes('"clientAccountId":null') ? [{ clientEmail: "Boss@Unlinked.test" }] : [],
      );
      expect(await pickSenderKind(["boss@unlinked.test"])).toBe("house");
    });

    it("an AI Agents client on an unlinked HOUSE project → house", async () => {
      agentClientFind.mockImplementation(async ({ where }: { where: object }) =>
        houseOnly(where) ? [{ contactEmail: "agent@unlinked.test", ccEmails: [] }] : [],
      );
      expect(await pickSenderKind(["agent@unlinked.test"])).toBe("house");
    });
  });

  it("only looks at HOUSE-agency client records", async () => {
    await pickSenderKind(["x@y.test"]);
    expect(JSON.stringify(accountFind.mock.calls[0][0].where)).toContain('"HOUSE"');
  });
});

describe("senders", () => {
  it("platformSender uses the grey account and the platform brand", async () => {
    expect(await platformSender()).toEqual({ auth: greyAuth, fromEmail: "info@team.marketing", fromName: "Grey Portal" });
  });

  it("platformSender is null when the grey account isn't connected", async () => {
    platAuth.mockResolvedValue(null);
    expect(await platformSender()).toBeNull();
  });

  it("agencySender: the agency's own Gmail login, named after the agency (Magnet)", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    const s = await agencySender("agency_magnet");
    expect(s).toMatchObject({ fromEmail: "info@magnet.test", fromName: "Magnet Marketing" });
    expect((s!.auth as unknown as { kind: string }).kind).toBe("agency-oauth");
    expect(platAuth).not.toHaveBeenCalled();
  });

  it("agencySender: another agency's own Gmail, in its own name; Magnet's login is never asked for", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    ownGmail.agency_b = "hello@bravo.test";
    expect(await agencySender("agency_b")).toMatchObject({ fromEmail: "hello@bravo.test", fromName: "Bravo Digital" });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith("agency_b", "GOOGLE_GMAIL");
  });

  it("agencySender: no own Gmail → the grey account in the agency's name", async () => {
    expect(await agencySender("agency_magnet")).toEqual({
      auth: greyAuth,
      fromEmail: "info@team.marketing",
      fromName: "Magnet Marketing",
    });
    expect(await agencySender("agency_b")).toMatchObject({ fromEmail: "info@team.marketing", fromName: "Bravo Digital" });
  });

  it("agencySender: a BROKEN own Gmail refuses; it never drops to grey", async () => {
    ownGmail.agency_magnet = "BROKEN";
    expect(await agencySender("agency_magnet")).toBeNull();
    expect(platAuth).not.toHaveBeenCalled();
  });

  it("agencySender: no own Gmail and no grey account → null", async () => {
    platConn.mockResolvedValue(null);
    platAuth.mockResolvedValue(null);
    expect(await agencySender("agency_b")).toBeNull();
  });

  it("houseAgencySender is agencySender(HOUSE_AGENCY_ID)", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    expect(await houseAgencySender()).toMatchObject({ fromEmail: "info@magnet.test" });
    expect(resolve).toHaveBeenCalledWith("agency_magnet", "GOOGLE_GMAIL");
    expect(agencyFirst).not.toHaveBeenCalled();
  });
});

describe("sendEmail sender selection", () => {
  it("team mail with the platform account not connected: not sent, and no agency Gmail is tried", async () => {
    userFind.mockImplementation(async () => []);
    ownGmail.agency_magnet = "info@magnet.test";
    platAuth.mockResolvedValue(null);
    platConn.mockResolvedValue(null);
    const r = await sendEmail({ to: "jom@team.test", subject: "s", react: el });
    expect(r).toEqual({ success: false, error: "Platform sender not connected" });
    expect(resolve).not.toHaveBeenCalled();
    expect(gmailFactory).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("team mail (notifications, digests) goes out as the grey account, never Magnet's Gmail", async () => {
    userFind.mockImplementation(async () => []);
    ownGmail.agency_magnet = "info@magnet.test";
    const r = await sendEmail({ to: "jom@team.test", subject: "s", react: el, fromName: "House Co" });
    expect(r.success).toBe(true);
    expect(gmailFactory.mock.calls[0][0].auth).toBe(greyAuth);
    expect(fromOf()).toBe("From: Grey Portal <info@team.marketing>");
    expect(resolve).not.toHaveBeenCalled();
  });

  it("mail to a Magnet client goes through Magnet's own Gmail connection (and the caller's fromName)", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    const r = await sendEmail({ to: "owner@houseclient.test", subject: "s", react: el, fromName: "House Team" });
    expect(r.success).toBe(true);
    expect((gmailFactory.mock.calls[0][0].auth as { kind: string }).kind).toBe("agency-oauth");
    expect(fromOf()).toBe("From: House Team <info@magnet.test>");
    expect(platAuth).not.toHaveBeenCalled();
  });

  it("mail to a Magnet client without Magnet's Gmail goes as the grey account in Magnet's name", async () => {
    const r = await sendEmail({ to: "owner@houseclient.test", subject: "s", react: el });
    expect(r.success).toBe(true);
    expect(gmailFactory.mock.calls[0][0].auth).toBe(greyAuth);
    expect(fromOf()).toBe("From: Magnet Marketing <info@team.marketing>");
  });

  it("mail to a Magnet client with neither login is not sent", async () => {
    platAuth.mockResolvedValue(null);
    platConn.mockResolvedValue(null);
    const r = await sendEmail({ to: "owner@houseclient.test", subject: "s", react: el });
    expect(r).toEqual({ success: false, error: "Agency sender not connected" });
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("mail to a Magnet client with a BROKEN Magnet Gmail is not sent (no grey fallback)", async () => {
    ownGmail.agency_magnet = "BROKEN";
    const r = await sendEmail({ to: "owner@houseclient.test", subject: "s", react: el });
    expect(r).toEqual({ success: false, error: "Agency sender not connected" });
    expect(platAuth).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("an agency user's sign-in code goes out as the grey account, never an agency's Gmail", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    const r = await sendEmail({ to: "owner@agency-a.test", subject: "code", react: el, platformOnly: true });
    expect(r.success).toBe(true);
    expect(gmailFactory.mock.calls[0][0].auth).toBe(greyAuth);
    expect(fromOf()).toContain("<info@team.marketing>");
    expect(resolve).not.toHaveBeenCalled();
  });

  it("platformOnly never uses an agency sender, even for a house address", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    platAuth.mockResolvedValue(null);
    const r = await sendEmail({ to: "owner@houseclient.test", subject: "s", react: el, platformOnly: true });
    expect(r).toEqual({ success: false, error: "Platform sender not connected" });
    expect(gmailFactory).not.toHaveBeenCalled();
  });

  it("white-label client addresses are still dropped first (agency end clients get nothing)", async () => {
    wl.mockResolvedValue(new Set(["client@agencyclient.test"]));
    const r = await sendEmail({ to: "client@agencyclient.test", subject: "s", react: el });
    expect(r).toMatchObject({ success: false, blocked: true });
    expect(platAuth).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("OUTBOUND_MODE=off refuses team mail before any sender (or token) is fetched", async () => {
    process.env.OUTBOUND_MODE = "off";
    await expect(sendEmail({ to: "owner@agency-a.test", subject: "s", react: el, platformOnly: true })).rejects.toBeInstanceOf(
      OutboundBlockedError,
    );
    expect(platAuth).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("OUTBOUND_MODE=off refuses mail to a Magnet client before any login is resolved", async () => {
    process.env.OUTBOUND_MODE = "off";
    ownGmail.agency_magnet = "info@magnet.test";
    await expect(sendEmail({ to: "owner@houseclient.test", subject: "s", react: el })).rejects.toBeInstanceOf(
      OutboundBlockedError,
    );
    expect(resolve).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });
});
