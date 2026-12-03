/**
 * @jest-environment node
 */
// New Gmail sign-ins don't ask for gmail.readonly (no CASA assessment). Reading
// a thread then refuses cleanly ("Reading email isn't enabled") without calling
// Gmail, an older grant that still has the read scope keeps reading, and sending
// works either way. Two agencies: Magnet (old grant, can read) and Bravo (new
// grant, send only).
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
import {
  READ_NOT_ENABLED,
  grantCanReadGmail,
  readThread,
  scopesAllowGmailRead,
  sendGmailReply,
} from "@/lib/email-replies/gmail";

const ownFind = prisma.agencyConnection.findUnique as jest.Mock;
const resolve = resolveAgencyGoogle as jest.Mock;
const fetchMock = jest.fn();
const SEND_ONLY = "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.send";
const WITH_READ = `${SEND_ONLY} https://www.googleapis.com/auth/gmail.readonly`;

function tokenInfo(scope: string) {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ scope }) });
}

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  ownFind.mockResolvedValue({ status: "CONNECTED" });
});

it("knows which scopes can read mail", () => {
  expect(scopesAllowGmailRead(SEND_ONLY)).toBe(false);
  expect(scopesAllowGmailRead(WITH_READ)).toBe(true);
  expect(scopesAllowGmailRead("https://mail.google.com/")).toBe(true);
  expect(scopesAllowGmailRead(null)).toBe(false);
});

it("a send-only grant: reading refuses with 'Reading email isn't enabled' and Gmail is never called", async () => {
  resolve.mockResolvedValue({ kind: "AGENCY", accessToken: "tok-bravo-1", accountEmail: "hello@bravo.test" });
  tokenInfo(SEND_ONLY);
  expect(await readThread("t1", "E2_agency_bravo")).toEqual({ ok: false, reason: "no_scope", error: READ_NOT_ENABLED });
  expect(threadsGet).not.toHaveBeenCalled();
  // The token goes in the POST body, never the URL.
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("https://oauth2.googleapis.com/tokeninfo");
  expect(String(url)).not.toContain("tok-bravo-1");
  expect(String((init as RequestInit).body)).toContain("access_token=tok-bravo-1");
});

it("sending still works on a send-only grant", async () => {
  resolve.mockResolvedValue({ kind: "AGENCY", accessToken: "tok-bravo-2", accountEmail: "hello@bravo.test" });
  expect(await sendGmailReply({ threadId: "t1", raw: "raw", agencyId: "E2_agency_bravo" })).toEqual({ id: "sent-1" });
  expect(messagesSend).toHaveBeenCalledTimes(1);
});

it("an older grant with gmail.readonly keeps reading (not marked broken)", async () => {
  resolve.mockResolvedValue({ kind: "AGENCY", accessToken: "tok-magnet-1", accountEmail: "info@magnet.test" });
  tokenInfo(WITH_READ);
  expect(await readThread("t1", "agency_magnet")).toEqual({ ok: true, messages: [] });
  expect(threadsGet).toHaveBeenCalledTimes(1);
});

it("remembers the answer per access token (one tokeninfo call)", async () => {
  tokenInfo(SEND_ONLY);
  expect(await grantCanReadGmail("tok-cache")).toBe(false);
  expect(await grantCanReadGmail("tok-cache")).toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("scopes unknown (tokeninfo down): tries the read, and a scope 403 is still the plain refusal", async () => {
  resolve.mockResolvedValue({ kind: "AGENCY", accessToken: "tok-bravo-3", accountEmail: "hello@bravo.test" });
  fetchMock.mockRejectedValueOnce(new Error("network"));
  threadsGet.mockRejectedValueOnce(Object.assign(new Error("Request had insufficient authentication scopes."), { code: 403 }));
  expect(await readThread("t1", "E2_agency_bravo")).toEqual({ ok: false, reason: "no_scope", error: READ_NOT_ENABLED });
});
