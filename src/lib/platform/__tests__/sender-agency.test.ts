/**
 * @jest-environment node
 */
// Task E1 (parity §6.7): client email goes out as the agency. pickSender resolves
// the agency from the context (client account → project → agency id), never from
// the recipient: its own GOOGLE_GMAIL → AGENCY_GMAIL; else the grey account with
// the agency's brand and Reply-To = Agency.replyToEmail → GREY_AS_AGENCY; else
// NONE. A BROKEN own Gmail is NONE (no grey fallback). Two agencies: Magnet and B.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn(), updateMany: jest.fn(async () => ({ count: 1 })) },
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
import { pickSender } from "@/lib/platform/sender";
import { sendEmail, TEAM_EMAIL } from "@/lib/email";
import { sendEmailViaGmail } from "@/lib/gmail";
import { resolveAgencyGoogle } from "@/lib/agencies/google";
import { AgencyConnectionError } from "@/lib/agencies/connections";

const clientFind = prisma.clientAccount.findUnique as jest.Mock;
const projectFind = prisma.project.findUnique as jest.Mock;
const agencyFind = prisma.agency.findUnique as jest.Mock;
const wl = findBlockedRecipients as jest.Mock;
const platAuth = getPlatformGoogleAuth as jest.Mock;
const platConn = getPlatformConnection as jest.Mock;
const resolve = resolveAgencyGoogle as jest.Mock;
const el = null as unknown as React.ReactElement;
const ENV = { ...process.env };
const greyAuth = { kind: "grey-oauth" };

type AgencyRow = { name: string; brandName: string; replyToEmail: string | null; clientEmailStartsAt: Date | null };
const NOTICE_OVER = new Date("2026-01-01T00:00:00Z");
let AGENCIES: Record<string, AgencyRow>;
const CLIENTS: Record<string, string> = { E1_client_magnet: "agency_magnet", E1_client_b: "agency_b" };
const PROJECTS: Record<string, string> = { E1_project_magnet: "agency_magnet", E1_project_b: "agency_b" };
/** Own Gmail logins by agency: an address (CONNECTED), "BROKEN", or absent (grey account). */
let ownGmail: Record<string, string> = {};

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...ENV };
  process.env.OUTBOUND_MODE = "live";
  process.env.PLATFORM_NAME = "Grey Portal";
  AGENCIES = {
    agency_magnet: { name: "Magnet Marketing", brandName: "Magnet Marketing", replyToEmail: "hello@magnet.test", clientEmailStartsAt: NOTICE_OVER },
    agency_b: { name: "Bravo Agency LLC", brandName: "Bravo Digital", replyToEmail: "team@bravo.test", clientEmailStartsAt: NOTICE_OVER },
  };
  ownGmail = {};
  wl.mockResolvedValue(new Set());
  platAuth.mockResolvedValue(greyAuth);
  platConn.mockResolvedValue({ refreshToken: "rt", accountEmail: "info@team.marketing" });
  clientFind.mockImplementation(async ({ where }: { where: { id: string } }) =>
    CLIENTS[where.id] ? { agencyId: CLIENTS[where.id] } : null,
  );
  projectFind.mockImplementation(async ({ where }: { where: { id: string } }) =>
    PROJECTS[where.id] ? { agencyId: PROJECTS[where.id] } : null,
  );
  agencyFind.mockImplementation(async ({ where }: { where: { id: string } }) => AGENCIES[where.id] ?? null);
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

/** A header of the n-th Gmail send. */
function header(name: string, i = 0): string | undefined {
  const raw = (gmailSend.mock.calls[i] as unknown as [{ requestBody: { raw: string } }])[0].requestBody.raw;
  const text = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString();
  return text.split("\r\n").find((l) => l.startsWith(`${name}:`));
}

describe("pickSender", () => {
  it("the agency's own Gmail → AGENCY_GMAIL (Magnet goes the same way)", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    const s = await pickSender({ clientAccountId: "E1_client_magnet" });
    expect(s).toMatchObject({ kind: "AGENCY_GMAIL", fromName: "Magnet Marketing" });
    if (s.kind === "NONE") throw new Error("expected a sender");
    expect(s.sender.fromEmail).toBe("info@magnet.test");
    expect((s.sender.auth as unknown as { kind: string }).kind).toBe("agency-oauth");
    expect(platAuth).not.toHaveBeenCalled();
  });

  it("agency B's own Gmail, found from the project", async () => {
    ownGmail.agency_b = "hello@bravo.test";
    const s = await pickSender({ projectId: "E1_project_b" });
    expect(s).toMatchObject({ kind: "AGENCY_GMAIL", fromName: "Bravo Digital" });
    if (s.kind === "NONE") throw new Error("expected a sender");
    expect(s.sender.fromEmail).toBe("hello@bravo.test");
    expect(resolve).toHaveBeenCalledWith("agency_b", "GOOGLE_GMAIL");
  });

  it("no own Gmail, grey connected and replyToEmail set → GREY_AS_AGENCY in the agency's name", async () => {
    const s = await pickSender({ agencyId: "agency_b" });
    expect(s).toMatchObject({ kind: "GREY_AS_AGENCY", fromName: "Bravo Digital", replyTo: "team@bravo.test" });
    if (s.kind === "NONE") throw new Error("expected a sender");
    expect(s.sender).toMatchObject({ auth: greyAuth, fromEmail: "info@team.marketing", fromName: "Bravo Digital" });
  });

  it("Magnet without its own Gmail is treated like any agency: grey as Magnet with its replyToEmail", async () => {
    const s = await pickSender({ clientAccountId: "E1_client_magnet" });
    expect(s).toMatchObject({ kind: "GREY_AS_AGENCY", fromName: "Magnet Marketing", replyTo: "hello@magnet.test" });
  });

  it("an empty brandName falls back to Agency.name", async () => {
    AGENCIES.agency_b.brandName = "  ";
    expect(await pickSender({ agencyId: "agency_b" })).toMatchObject({ kind: "GREY_AS_AGENCY", fromName: "Bravo Agency LLC" });
  });

  it("no replyToEmail → NONE (grey is never used without it)", async () => {
    AGENCIES.agency_b.replyToEmail = null;
    const s = await pickSender({ agencyId: "agency_b" });
    expect(s.kind).toBe("NONE");
    expect(s).toMatchObject({ reason: expect.stringMatching(/reply-to/i) });
    // The rule is decided before any network work (review M4): no grey token fetched.
    expect(platAuth).not.toHaveBeenCalled();
  });

  it("grey account not connected → NONE", async () => {
    platConn.mockResolvedValue(null);
    platAuth.mockResolvedValue(null);
    const s = await pickSender({ agencyId: "agency_b" });
    expect(s).toMatchObject({ kind: "NONE", reason: expect.stringMatching(/not connected/i) });
  });

  it("a BROKEN own Gmail → NONE, never the grey account", async () => {
    ownGmail.agency_b = "BROKEN";
    const s = await pickSender({ clientAccountId: "E1_client_b" });
    expect(s).toMatchObject({ kind: "NONE", reason: expect.stringMatching(/broken/i) });
    expect(platAuth).not.toHaveBeenCalled();
  });

  it("agency B's client never gets agency A's (Magnet's) sender", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    const s = await pickSender({ clientAccountId: "E1_client_b", agencyId: "agency_magnet" });
    expect(s).toMatchObject({ kind: "GREY_AS_AGENCY", fromName: "Bravo Digital" });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith("agency_b", "GOOGLE_GMAIL");
  });

  it("an unknown client or project → NONE; it never falls through to the agencyId", async () => {
    expect(await pickSender({ clientAccountId: "nope", agencyId: "agency_magnet" })).toMatchObject({ kind: "NONE" });
    expect(await pickSender({ projectId: "nope", agencyId: "agency_magnet" })).toMatchObject({ kind: "NONE" });
    expect(resolve).not.toHaveBeenCalled();
  });

  it("an empty context → NONE", async () => {
    expect(await pickSender({})).toMatchObject({ kind: "NONE" });
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe("sendEmail with a context", () => {
  it("GREY_AS_AGENCY: From is the agency's brand on the grey address, Reply-To is replyToEmail", async () => {
    const r = await sendEmail({ to: "owner@bclient.test", subject: "s", react: el, context: { clientAccountId: "E1_client_b" } });
    expect(r.success).toBe(true);
    expect(gmailFactory.mock.calls[0][0].auth).toBe(greyAuth);
    expect(header("From")).toBe("From: Bravo Digital <info@team.marketing>");
    expect(header("Reply-To")).toBe("Reply-To: team@bravo.test");
  });

  it("AGENCY_GMAIL: the agency's own address", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    const r = await sendEmail({ to: "owner@mclient.test", subject: "s", react: el, context: { projectId: "E1_project_magnet" } });
    expect(r.success).toBe(true);
    expect(header("From")).toBe("From: Magnet Marketing <info@magnet.test>");
  });

  it("the agency comes from the context, not the recipient address", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    // An address that might be Magnet's client: the context (agency B) decides.
    await sendEmail({ to: "owner@mclient.test", subject: "s", react: el, context: { agencyId: "agency_b" } });
    expect(resolve).toHaveBeenCalledWith("agency_b", "GOOGLE_GMAIL");
    expect(resolve).not.toHaveBeenCalledWith("agency_magnet", expect.anything());
    expect(header("From")).toBe("From: Bravo Digital <info@team.marketing>");
  });

  it("NONE: nothing is sent and the reason is returned", async () => {
    AGENCIES.agency_b.replyToEmail = null;
    const r = await sendEmail({ to: "owner@bclient.test", subject: "s", react: el, context: { agencyId: "agency_b" } });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/reply-to/i);
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("team mail goes out from the grey account in the platform's name; no agency login is resolved", async () => {
    ownGmail.agency_magnet = "info@magnet.test";
    const r = await sendEmail({ to: "jom@team.test", subject: "s", react: el, context: TEAM_EMAIL });
    expect(r.success).toBe(true);
    expect(header("From")).toBe("From: Grey Portal <info@team.marketing>");
    expect(header("Reply-To")).toBeUndefined();
    expect(resolve).not.toHaveBeenCalled();
  });

  it("a client-facing send without context is a type error and refused at runtime", async () => {
    // @ts-expect-error context is required
    const r = await sendEmail({ to: "owner@bclient.test", subject: "s", react: el });
    expect(r).toMatchObject({ success: false, error: expect.stringMatching(/context/i) });
    const r2 = await sendEmail({ to: "owner@bclient.test", subject: "s", react: el, context: {} });
    expect(r2).toMatchObject({ success: false, error: expect.stringMatching(/context/i) });
    expect(resolve).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("another agency's client is dropped before the sender is picked (E2 recipient guard)", async () => {
    wl.mockResolvedValue(new Set(["owner@mclient.test"]));
    const r = await sendEmail({ to: "owner@mclient.test", subject: "s", react: el, context: { clientAccountId: "E1_client_b" } });
    expect(r).toMatchObject({ success: false, blocked: true });
    expect(wl).toHaveBeenCalledWith(["owner@mclient.test"], "agency_b");
    expect(resolve).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("a Reply-To with a line break is never written into the headers", async () => {
    AGENCIES.agency_b.replyToEmail = "team@bravo.test\r\nBcc: x@evil.test";
    const r = await sendEmail({ to: "owner@bclient.test", subject: "s", react: el, context: { agencyId: "agency_b" } });
    expect(r.success).toBe(false);
    expect(gmailSend).not.toHaveBeenCalled();
  });
});

describe("OUTBOUND_MODE=off refuses every send path", () => {
  beforeEach(() => {
    process.env.OUTBOUND_MODE = "off";
    ownGmail.agency_magnet = "info@magnet.test";
  });

  it("agency client mail (AGENCY_GMAIL) before any login is resolved", async () => {
    await expect(
      sendEmail({ to: "owner@mclient.test", subject: "s", react: el, context: { clientAccountId: "E1_client_magnet" } }),
    ).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(resolve).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("agency client mail (GREY_AS_AGENCY) before any login is resolved", async () => {
    await expect(
      sendEmail({ to: "owner@bclient.test", subject: "s", react: el, context: { agencyId: "agency_b" } }),
    ).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(platAuth).not.toHaveBeenCalled();
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("team mail", async () => {
    await expect(sendEmail({ to: "jom@team.test", subject: "s", react: el, context: TEAM_EMAIL })).rejects.toBeInstanceOf(
      OutboundBlockedError,
    );
    expect(platAuth).not.toHaveBeenCalled();
  });

  it("the Gmail layer itself, even with a sender in hand", async () => {
    const sender = { auth: greyAuth as never, fromEmail: "info@team.marketing", fromName: "Bravo Digital" };
    await expect(
      sendEmailViaGmail({ to: "owner@bclient.test", subject: "s", react: el, sender, replyTo: "team@bravo.test" }),
    ).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(gmailSend).not.toHaveBeenCalled();
  });
});
