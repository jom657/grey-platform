/**
 * @jest-environment node
 */
// Email-task replies read and answer a thread in the mailbox of the task's
// project's agency (Task E2: every agency, Magnet included), so they use only
// that agency's own GOOGLE_GMAIL connection. The grey account can't see an
// agency's mailbox and is never used here; there is no env Gmail. Two agencies:
// Magnet and Bravo.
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
  getInboxGmail,
  inboxAddress,
  isInboxConfigured,
  isOwnAddress,
  ownAddresses,
  readThread,
  sendGmailReply,
} from "@/lib/email-replies/gmail";

const ownFind = prisma.agencyConnection.findUnique as jest.Mock;
const resolve = resolveAgencyGoogle as jest.Mock;
const MAGNET = "agency_magnet";
const BRAVO = "E2_agency_bravo";

beforeEach(() => {
  jest.clearAllMocks();
  resolve.mockResolvedValue({ kind: "AGENCY", accessToken: "tok", accountEmail: "info@magnet.test" });
});

it("uses Magnet's own CONNECTED Gmail login for Magnet's tasks", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  expect(await getInboxGmail(MAGNET)).toMatchObject({ email: "info@magnet.test" });
  expect(ownFind.mock.calls[0][0].where).toEqual({ agencyId_service: { agencyId: MAGNET, service: "GOOGLE_GMAIL" } });
  expect(resolve).toHaveBeenCalledWith(MAGNET, "GOOGLE_GMAIL");
  expect(await isInboxConfigured(MAGNET)).toBe(true);
});

it("uses agency B's own mailbox for B's tasks, never Magnet's", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  resolve.mockResolvedValue({ kind: "AGENCY", accessToken: "tok-b", accountEmail: "hello@bravo.test" });
  expect(await getInboxGmail(BRAVO)).toMatchObject({ email: "hello@bravo.test" });
  expect(ownFind.mock.calls[0][0].where).toEqual({ agencyId_service: { agencyId: BRAVO, service: "GOOGLE_GMAIL" } });
  expect(resolve).toHaveBeenCalledWith(BRAVO, "GOOGLE_GMAIL");
  expect(resolve).not.toHaveBeenCalledWith(MAGNET, expect.anything());
  await sendGmailReply({ threadId: "t1", raw: "raw", agencyId: BRAVO });
  expect(resolve).not.toHaveBeenCalledWith(MAGNET, expect.anything());
});

it("no own Gmail row: not configured, and the grey account is never asked", async () => {
  ownFind.mockResolvedValue(null);
  expect(await getInboxGmail(BRAVO)).toBeNull();
  expect(await isInboxConfigured(BRAVO)).toBe(false);
  expect(await readThread("t1", BRAVO)).toEqual({ ok: false, reason: "not_configured" });
  expect(resolve).not.toHaveBeenCalled();
  expect(threadsGet).not.toHaveBeenCalled();
});

it("a BROKEN own Gmail is not configured either", async () => {
  ownFind.mockResolvedValue({ status: "BROKEN" });
  expect(await getInboxGmail(MAGNET)).toBeNull();
  await expect(sendGmailReply({ threadId: "t1", raw: "x", agencyId: MAGNET })).rejects.toThrow(/isn't set up/);
  expect(messagesSend).not.toHaveBeenCalled();
});

it("a grant revoked mid-run (resolver throws) is not configured, nothing sent", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  resolve.mockRejectedValue(new AgencyConnectionError("GOOGLE_GMAIL", null));
  expect(await getInboxGmail(MAGNET)).toBeNull();
});

it("a grey resolution is refused (the thread lives in the agency's own mailbox)", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  resolve.mockResolvedValue({ kind: "GREY", accessToken: "g", accountEmail: "info@team.marketing" });
  expect(await getInboxGmail(BRAVO)).toBeNull();
});

it("a connected mailbox counts as us once resolved (never a reply recipient)", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  resolve.mockResolvedValue({ kind: "AGENCY", accessToken: "tok", accountEmail: "Hello@MagnetMailbox.test" });
  await getInboxGmail(MAGNET);
  expect(ownAddresses()).toContain("hello@magnetmailbox.test");
  expect(isOwnAddress("hello@magnetmailbox.test")).toBe(true);
});

it("a mailbox on a public provider doesn't make the whole provider us", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  resolve.mockResolvedValue({ kind: "AGENCY", accessToken: "tok", accountEmail: "bravo.agency@gmail.com" });
  await getInboxGmail(BRAVO);
  expect(isOwnAddress("bravo.agency@gmail.com")).toBe(true);
  expect(isOwnAddress("some.client@gmail.com")).toBe(false);
});

it("inboxAddress reads the connection's address without a token, only when CONNECTED", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED", label: "Info@Magnet.test" });
  expect(await inboxAddress(MAGNET)).toBe("info@magnet.test");
  ownFind.mockResolvedValue({ status: "BROKEN", label: "info@magnet.test" });
  expect(await inboxAddress(MAGNET)).toBeNull();
  expect(resolve).not.toHaveBeenCalled();
});

it("sends a reply through the agency's own mailbox", async () => {
  ownFind.mockResolvedValue({ status: "CONNECTED" });
  expect(await sendGmailReply({ threadId: "t1", raw: "raw", agencyId: MAGNET })).toEqual({ id: "sent-1" });
  expect(messagesSend).toHaveBeenCalledTimes(1);
});
