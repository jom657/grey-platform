/**
 * @jest-environment node
 */
// Which Gmail account an email goes out from (spec §6.5, Task 7): Magnet's own
// (HOUSE) clients keep Magnet's sender; everything else goes out as the
// platform grey account, or not at all. Never the env Gmail for agency mail.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findMany: jest.fn() },
    clientAccount: { findMany: jest.fn() },
    client: { findMany: jest.fn() },
    project: { findMany: jest.fn(async () => []) },
  },
}));
jest.mock("@/lib/agencies/recipients", () => ({ findWhiteLabelRecipients: jest.fn(async () => new Set()) }));
jest.mock("@/lib/platform/google", () => ({ getPlatformGoogleAuth: jest.fn() }));
jest.mock("@/lib/platform/connections", () => ({ getPlatformConnection: jest.fn() }));

const gmailSend = jest.fn(async () => ({ data: { id: "msg1" } }));
const gmailFactory = jest.fn((opts: { auth: unknown }) => (void opts, { users: { messages: { send: gmailSend } } }));
jest.mock("googleapis", () => {
  class OAuth2 {
    kind = "env-oauth";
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
import { getPlatformConnection } from "@/lib/platform/connections";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { houseSender, pickSenderKind, platformSender } from "@/lib/platform/sender";
import { sendEmail } from "@/lib/email";

const userFind = prisma.user.findMany as jest.Mock;
const accountFind = prisma.clientAccount.findMany as jest.Mock;
const agentClientFind = prisma.client.findMany as jest.Mock;
const wl = findWhiteLabelRecipients as jest.Mock;
const platAuth = getPlatformGoogleAuth as jest.Mock;
const platConn = getPlatformConnection as jest.Mock;
const el = null as unknown as React.ReactElement;
const ENV = { ...process.env };
const greyAuth = { kind: "grey-oauth" };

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
  process.env.GMAIL_CLIENT_ID = "env-id";
  process.env.GMAIL_CLIENT_SECRET = "env-secret";
  process.env.GMAIL_REFRESH_TOKEN = "env-rt";
  process.env.GMAIL_USER_EMAIL = "house@magnet.test";
  process.env.HOUSE_SENDER_NAME = "House Co";
  process.env.PLATFORM_NAME = "Grey Portal";
  wl.mockResolvedValue(new Set());
  seed();
  platAuth.mockResolvedValue(greyAuth);
  platConn.mockResolvedValue({ refreshToken: "rt", accountEmail: "info@team.marketing" });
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
  it("houseSender uses the env Gmail login and HOUSE_SENDER_NAME", () => {
    const s = houseSender();
    expect(s).toMatchObject({ fromEmail: "house@magnet.test", fromName: "House Co" });
  });

  it("houseSender is null without env Gmail", () => {
    delete process.env.GMAIL_REFRESH_TOKEN;
    expect(houseSender()).toBeNull();
  });

  it("platformSender uses the grey account and the platform brand", async () => {
    expect(await platformSender()).toEqual({ auth: greyAuth, fromEmail: "info@team.marketing", fromName: "Grey Portal" });
  });

  it("platformSender is null when the grey account isn't connected", async () => {
    platAuth.mockResolvedValue(null);
    expect(await platformSender()).toBeNull();
  });
});

describe("sendEmail sender selection", () => {
  it("team mail with the platform account not connected: refused, env Gmail never used", async () => {
    userFind.mockImplementation(async () => []);
    platAuth.mockResolvedValue(null);
    platConn.mockResolvedValue(null);
    const r = await sendEmail({ to: "jom@team.test", subject: "s", react: el });
    expect(r).toEqual({ success: false, error: "Platform sender not connected" });
    expect(gmailFactory).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("team mail goes out as the grey account", async () => {
    userFind.mockImplementation(async () => []);
    const r = await sendEmail({ to: "jom@team.test", subject: "s", react: el, fromName: "House Co" });
    expect(r.success).toBe(true);
    expect(gmailFactory.mock.calls[0][0].auth).toBe(greyAuth);
    expect(fromOf()).toBe("From: Grey Portal <info@team.marketing>");
  });

  it("mail to a Magnet client uses houseSender (and the caller's fromName)", async () => {
    const r = await sendEmail({ to: "owner@houseclient.test", subject: "s", react: el, fromName: "House Team" });
    expect(r.success).toBe(true);
    expect((gmailFactory.mock.calls[0][0].auth as { kind: string }).kind).toBe("env-oauth");
    expect(fromOf()).toBe("From: House Team <house@magnet.test>");
    expect(platAuth).not.toHaveBeenCalled();
  });

  it("an agency user's sign-in code goes out as the grey account, never the house Gmail", async () => {
    const r = await sendEmail({ to: "owner@agency-a.test", subject: "code", react: el, platformOnly: true });
    expect(r.success).toBe(true);
    expect(gmailFactory.mock.calls[0][0].auth).toBe(greyAuth);
    expect(fromOf()).toContain("<info@team.marketing>");
  });

  it("platformOnly never uses the house sender, even for a house address", async () => {
    platAuth.mockResolvedValue(null);
    const r = await sendEmail({ to: "owner@houseclient.test", subject: "s", react: el, platformOnly: true });
    expect(r).toEqual({ success: false, error: "Platform sender not connected" });
    expect(gmailFactory).not.toHaveBeenCalled();
  });

  it("white-label client addresses are still dropped first", async () => {
    wl.mockResolvedValue(new Set(["client@agencyclient.test"]));
    const r = await sendEmail({ to: "client@agencyclient.test", subject: "s", react: el });
    expect(r).toMatchObject({ success: false, blocked: true });
    expect(platAuth).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("OUTBOUND_MODE=off refuses before any sender (or token) is fetched", async () => {
    process.env.OUTBOUND_MODE = "off";
    await expect(sendEmail({ to: "owner@agency-a.test", subject: "s", react: el, platformOnly: true })).rejects.toBeInstanceOf(
      OutboundBlockedError,
    );
    expect(platAuth).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });
});
