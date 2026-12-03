// One test per guarded send function: with OUTBOUND_MODE=off the function
// rejects with OutboundBlockedError and the network layer is never called.
// (jest.setup.ts defaults other suites to live; these set off explicitly.)
import React from "react";

const gmailSend = jest.fn();
jest.mock("googleapis", () => ({
  google: {
    auth: { OAuth2: jest.fn(() => ({ setCredentials: jest.fn() })) },
    gmail: jest.fn(() => ({ users: { messages: { send: gmailSend } } })),
  },
}));

jest.mock("@/lib/agencies/google", () => ({
  agencyForGbpLocation: jest.fn(async () => null),
  dropAgencyGoogleToken: jest.fn(),
  getAgencyGoogleToken: jest.fn(async () => "agency-token"),
}));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: async () => true, isGbpSetUp: () => true }));
const sockSendMessage = jest.fn();
jest.mock("@/lib/whatsapp/connection", () => ({ getSocket: () => ({ sendMessage: sockSendMessage }) }));

import { OutboundBlockedError } from "@/lib/platform/outbound";

const ENV = { ...process.env };
const fetchMock = jest.fn();

beforeEach(() => {
  process.env = {
    ...ENV,
    OUTBOUND_MODE: "off",
    GMAIL_CLIENT_ID: "id",
    GMAIL_CLIENT_SECRET: "secret",
    GMAIL_REFRESH_TOKEN: "refresh",
    GMAIL_USER_EMAIL: "sender@example.com",
  };
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  gmailSend.mockReset();
});
afterAll(() => {
  process.env = ENV;
});

// A sender is always passed now (no server-setting Gmail); the guard runs first anyway.
const SENDER = { auth: {} as never, fromEmail: "info@team.marketing", fromName: "Grey" };

describe("email", () => {
  it("sendEmailViaGmail is refused before Gmail is called", async () => {
    const { sendEmailViaGmail } = await import("@/lib/gmail");
    await expect(
      sendEmailViaGmail({ to: "client@realbusiness.com", subject: "s", react: React.createElement("p", null, "x"), sender: SENDER }),
    ).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("in test mode a cc outside the allowlist is refused", async () => {
    process.env.OUTBOUND_MODE = "test";
    process.env.OUTBOUND_TEST_ALLOWLIST = "team@example.com";
    const { sendEmailViaGmail } = await import("@/lib/gmail");
    await expect(
      sendEmailViaGmail({
        to: "team@example.com",
        cc: ["client@realbusiness.com"],
        subject: "s",
        react: React.createElement("p", null, "x"),
        sender: SENDER,
      }),
    ).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(gmailSend).not.toHaveBeenCalled();
  });
});

describe("gbp", () => {
  const LOC = "accounts/1/locations/2";
  it.each([
    ["replyToReview", (m: typeof import("@/lib/gbp/api")) => m.replyToReview(LOC, "r1", "Thanks!")],
    ["deleteReply", (m: typeof import("@/lib/gbp/api")) => m.deleteReply(LOC, "r1")],
    ["createLocalPost", (m: typeof import("@/lib/gbp/api")) => m.createLocalPost(LOC, { summary: "Hi" })],
    ["deleteLocalPost", (m: typeof import("@/lib/gbp/api")) => m.deleteLocalPost(`${LOC}/localPosts/9`)],
    ["uploadMedia", (m: typeof import("@/lib/gbp/api")) => m.uploadMedia(LOC, "https://x.test/a.jpg")],
  ])("%s is refused before Google is called", async (_name, call) => {
    const m = await import("@/lib/gbp/api");
    await expect(call(m)).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("whatsapp", () => {
  const GROUP = "120363000000000000@g.us";
  it.each([
    ["sendTextToGroup", (p: import("@/lib/whatsapp/provider/types").WhatsappProvider) => p.sendTextToGroup({ groupJid: GROUP, body: "hi" })],
    ["sendMediaToGroup", (p: import("@/lib/whatsapp/provider/types").WhatsappProvider) =>
      p.sendMediaToGroup({ groupJid: GROUP, kind: "image", mimeType: "image/png", filename: "a.png", bytes: Buffer.from("x") })],
    ["sendReaction", (p: import("@/lib/whatsapp/provider/types").WhatsappProvider) => p.sendReaction({ groupJid: GROUP, messageId: "m1", emoji: "👍" })],
  ])("whapi %s is refused before Whapi is called", async (_name, call) => {
    const { createWhapiProvider } = await import("@/lib/whatsapp/provider/whapi");
    const p = await createWhapiProvider("whapi-token");
    await expect(call(p)).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("baileys sendReaction is refused before the socket is used", async () => {
    const { baileysProvider } = await import("@/lib/whatsapp/provider/baileys");
    await expect(baileysProvider.sendReaction({ groupJid: GROUP, messageId: "m1", emoji: "👍" })).rejects.toBeInstanceOf(
      OutboundBlockedError,
    );
    expect(sockSendMessage).not.toHaveBeenCalled();
  });
});

describe("discord", () => {
  it("notifyDiscord is refused without throwing (it never blocks its caller)", async () => {
    process.env.DISCORD_WEBHOOK_EMAIL_TASKS = "https://discord.test/webhook";
    const { notifyDiscord } = await import("@/lib/notifications/discord");
    await expect(notifyDiscord("email-tasks", { content: "x" } as never)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
