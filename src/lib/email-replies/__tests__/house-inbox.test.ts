/**
 * @jest-environment node
 */
// Email-task replies read and answer threads in Magnet's own mailbox, so they
// use only the house agency's own GOOGLE_GMAIL connection (Task B0). The grey
// account can't see that mailbox and is never used here; there is no env Gmail.
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { agencyConnection: { findUnique: jest.fn() } } }));
jest.mock("@/lib/agencies/google", () => ({ resolveAgencyGoogle: jest.fn() }));
jest.mock("@/lib/agencies/google-oauth", () => ({ googleClientFor: jest.fn(() => ({ id: "plat-id", secret: "plat-secret" })) }));
const threadsGet = jest.fn(async () => ({ data: { messages: [] } }));
const messagesSend = jest.fn(async () => ({ data: { id: "sent-1" } }));
jest.mock("googleapis", () => {
  class OAuth2 {
    setCredentials() {}
  }
  return { google: { auth: { OAuth2 }, gmail: () => ({ users: { threads: { get: threadsGet }, messages: { send: messagesSend } } }) } };
});

import prisma from "@/lib/prisma";
import { resolveAgencyGoogle } from "@/lib/agencies/google";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import {
  getHouseInboxGmail,
  houseInboxAddress,
  isHouseInboxConfigured,
  isOwnAddress,
  ownAddresses,
  readThread,
  sendGmailReply,
} from "@/lib/email-replies/gmail";

const ownFind = prisma.agencyConnection.findUnique as jest.Mock;
const resolve = resolveAgencyGoogle as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  resolve.mockResolvedValue({ kind: "AGENCY", accessToken: "tok", accountEmail: "info@magnet.test" });
});

it("uses Magnet's own CONNECTED Gmail login", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  expect(await getHouseInboxGmail()).toMatchObject({ email: "info@magnet.test" });
  expect(ownFind.mock.calls[0][0].where).toEqual({
    agencyId_service: { agencyId: "agency_magnet", service: "GOOGLE_GMAIL" },
  });
  expect(resolve).toHaveBeenCalledWith("agency_magnet", "GOOGLE_GMAIL");
  expect(await isHouseInboxConfigured()).toBe(true);
});

it("no own Gmail row: not configured, and the grey account is never asked", async () => {
  ownFind.mockResolvedValue(null);
  expect(await getHouseInboxGmail()).toBeNull();
  expect(await isHouseInboxConfigured()).toBe(false);
  expect(await readThread("t1")).toEqual({ ok: false, reason: "not_configured" });
  expect(resolve).not.toHaveBeenCalled();
  expect(threadsGet).not.toHaveBeenCalled();
});

it("a BROKEN own Gmail is not configured either", async () => {
  ownFind.mockResolvedValue({ status: "BROKEN" });
  expect(await getHouseInboxGmail()).toBeNull();
  await expect(sendGmailReply({ threadId: "t1", raw: "x" })).rejects.toThrow(/isn't set up/);
  expect(messagesSend).not.toHaveBeenCalled();
});

it("a grant revoked mid-run (resolver throws) is not configured, nothing sent", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  resolve.mockRejectedValue(new AgencyConnectionError("GOOGLE_GMAIL", null));
  expect(await getHouseInboxGmail()).toBeNull();
});

it("a grey resolution is refused (the thread lives in Magnet's mailbox)", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  resolve.mockResolvedValue({ kind: "GREY", accessToken: "g", accountEmail: "info@team.marketing" });
  expect(await getHouseInboxGmail()).toBeNull();
});

it("the connected mailbox counts as us once resolved (never a reply recipient)", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  resolve.mockResolvedValue({ kind: "AGENCY", accessToken: "tok", accountEmail: "Hello@MagnetMailbox.test" });
  await getHouseInboxGmail();
  expect(ownAddresses()).toContain("hello@magnetmailbox.test");
  expect(isOwnAddress("hello@magnetmailbox.test")).toBe(true);
});

it("houseInboxAddress reads the connection's address without a token, only when CONNECTED", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED", label: "Info@Magnet.test" });
  expect(await houseInboxAddress()).toBe("info@magnet.test");
  ownFind.mockResolvedValue({ status: "BROKEN", label: "info@magnet.test" });
  expect(await houseInboxAddress()).toBeNull();
  expect(resolve).not.toHaveBeenCalled();
});

it("sends a reply through Magnet's own mailbox", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  expect(await sendGmailReply({ threadId: "t1", raw: "raw" })).toEqual({ id: "sent-1" });
  expect(messagesSend).toHaveBeenCalledTimes(1);
});
