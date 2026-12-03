/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    emailReply: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    task: { findUnique: jest.fn(), update: jest.fn() },
    column: { findFirst: jest.fn() },
    activityLog: { create: jest.fn() },
  },
}));
jest.mock("@/lib/email-replies/gmail", () => ({
  ...jest.requireActual("@/lib/email-replies/gmail"),
  readThread: jest.fn(),
  sendGmailReply: jest.fn(),
  inboxAddress: jest.fn(async () => "info@magnet.test"),
}));
// Sender and gate have their own tests (email-replies/__tests__/agency-replies.test.ts):
// here the project's agency has its own Gmail and its client email is on.
jest.mock("@/lib/platform/sender", () => ({
  pickSender: jest.fn(async () => ({
    kind: "AGENCY_GMAIL",
    agencyId: "agency_magnet",
    sender: { fromEmail: "info@magnet.test", fromName: "Magnet House" },
    fromName: "Magnet House",
  })),
}));
jest.mock("@/lib/agencies/client-email-notice", () => ({ clientEmailGate: jest.fn(async () => ({ open: true })) }));
jest.mock("@/lib/agencies/recipients", () => ({ findBlockedRecipients: jest.fn(async () => new Set()) }));

import prisma from "@/lib/prisma";
import { readThread, sendGmailReply, type ThreadMessage } from "@/lib/email-replies/gmail";
import { sendEmailReply, reconcileSending, replyMessageId } from "@/lib/email-replies/send";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const send = sendGmailReply as jest.Mock;
const thread = readThread as jest.Mock;

const edits = { to: ["bob@acme.com"], cc: ["ann@acme.com"], subject: "Re: Hero image", body: "Hi Bob, on it." };
const ROW = {
  id: "r1",
  taskId: "t1",
  threadId: "th1",
  status: "READY",
  inReplyToMessageId: "<m1@acme>",
  createdAt: new Date("2026-10-01T11:00:00Z"),
};
const m = (id: string, rfc: string, at: string, from = "bob@acme.com"): ThreadMessage => ({
  id,
  rfcMessageId: rfc,
  from,
  fromEmail: from,
  to: [],
  cc: [],
  subject: "Hero image",
  date: new Date(at),
  text: "x",
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.GMAIL_USER_EMAIL = "info@magnetmarketingseo.com";
  db.emailReply.findUnique.mockResolvedValue(ROW);
  db.emailReply.updateMany.mockResolvedValue({ count: 1 });
  db.emailReply.update.mockResolvedValue({});
  db.task.findUnique.mockResolvedValue({ id: "t1", projectId: "p1", subprojectId: "s1", column: { name: "New" }, project: { agencyId: "agency_magnet" } });
  db.column.findFirst.mockResolvedValue({ id: "col-review" });
  db.activityLog.create.mockResolvedValue({});
  thread.mockResolvedValue({ ok: true, messages: [m("a", "<a@acme>", "2026-09-30T10:00:00Z"), m("m1", "<m1@acme>", "2026-10-01T10:00:00Z")] });
  send.mockResolvedValue({ id: "gm-1" });
});

it("sends with threadId and In-Reply-To / References, marks SENT, moves New → In Review, logs activity", async () => {
  const out = await sendEmailReply("r1", edits, "u1");
  expect(out).toEqual({ ok: true });
  expect(send).toHaveBeenCalledTimes(1);
  const { threadId, raw } = send.mock.calls[0][0];
  // From is the connected house mailbox.
  expect(raw).toMatch(/^From: .*<info@magnet\.test>/m);
  expect(threadId).toBe("th1");
  expect(raw).toContain("In-Reply-To: <m1@acme>");
  expect(raw).toContain("References: <a@acme> <m1@acme>");
  expect(raw).toContain("Cc: ann@acme.com");
  expect(db.emailReply.update).toHaveBeenCalledWith({
    where: { id: "r1" },
    data: expect.objectContaining({ status: "SENT", sentMessageId: "gm-1", sentById: "u1", error: null }),
  });
  expect(db.task.update).toHaveBeenCalledWith({ where: { id: "t1" }, data: { columnId: "col-review" } });
  expect(db.activityLog.create.mock.calls[0][0].data).toMatchObject({ projectId: "p1", userId: "u1", type: "EMAIL_REPLY_SENT" });
});

it("sends once under concurrent calls", async () => {
  db.emailReply.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
  db.emailReply.findUnique.mockResolvedValueOnce(ROW).mockResolvedValueOnce(ROW).mockResolvedValue({ ...ROW, status: "SENDING" });
  const [a, b] = await Promise.all([sendEmailReply("r1", edits, "u1"), sendEmailReply("r1", edits, "u2")]);
  expect(send).toHaveBeenCalledTimes(1);
  expect([a, b]).toContainEqual({ ok: true });
  expect([a, b]).toContainEqual(expect.objectContaining({ ok: false, code: "ALREADY_SENT" }));
});

it("warns when the thread has a newer message", async () => {
  thread.mockResolvedValue({
    ok: true,
    messages: [m("m1", "<m1@acme>", "2026-10-01T10:00:00Z"), m("m2", "<m2@x>", "2026-10-02T09:00:00Z", "info@magnetmarketingseo.com")],
  });
  const out = await sendEmailReply("r1", edits, "u1");
  expect(out).toMatchObject({ ok: false, code: "NEWER_MESSAGE", newer: { from: "info@magnetmarketingseo.com" } });
  expect(send).not.toHaveBeenCalled();
  expect(db.emailReply.updateMany).not.toHaveBeenCalled();
});

it("force sends anyway", async () => {
  thread.mockResolvedValue({
    ok: true,
    messages: [m("m1", "<m1@acme>", "2026-10-01T10:00:00Z"), m("m2", "<m2@x>", "2026-10-02T09:00:00Z")],
  });
  expect(await sendEmailReply("r1", edits, "u1", { force: true })).toEqual({ ok: true });
  expect(send).toHaveBeenCalledTimes(1);
});

it("skips the newer-message check without read scope", async () => {
  thread.mockResolvedValue({ ok: false, reason: "no_scope" });
  expect(await sendEmailReply("r1", edits, "u1")).toEqual({ ok: true });
  expect(send.mock.calls[0][0].raw).toContain("References: <m1@acme>");
});

it("keeps the edits and reverts to READY when Gmail definitely rejected it (4xx)", async () => {
  send.mockRejectedValueOnce(Object.assign(new Error("Invalid To header"), { code: 400 }));
  const out = await sendEmailReply("r1", edits, "u1");
  expect(out).toMatchObject({ ok: false, code: "SEND_FAILED", error: expect.stringContaining("Invalid To header") });
  expect(db.emailReply.update).toHaveBeenCalledWith({
    where: { id: "r1" },
    data: { status: "READY", error: expect.stringContaining("Invalid To header") },
  });
  // the claim saved the edits
  expect(db.emailReply.updateMany.mock.calls[0][0].data).toMatchObject({ status: "SENDING", ...edits });
});

it("leaves the row SENDING when it can't tell whether Gmail sent it (timeout / 5xx)", async () => {
  send.mockRejectedValueOnce(Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }));
  const out = await sendEmailReply("r1", edits, "u1");
  expect(out).toMatchObject({ ok: false, code: "SEND_FAILED", error: expect.stringMatching(/may have been sent/i) });
  const toReady = db.emailReply.update.mock.calls.find((c) => c[0].data.status === "READY");
  expect(toReady).toBeUndefined();
});

it("never reverts to READY when the email went out but saving SENT fails", async () => {
  db.emailReply.update.mockRejectedValueOnce(new Error("db down"));
  const out = await sendEmailReply("r1", edits, "u1");
  expect(out).toEqual({ ok: true });
  expect(send).toHaveBeenCalledTimes(1);
  expect(db.emailReply.update.mock.calls.some((c) => c[0].data.status === "READY")).toBe(false);
});

it("puts our own Message-ID on the email", async () => {
  await sendEmailReply("r1", edits, "u1");
  expect(send.mock.calls[0][0].raw).toContain(`Message-ID: ${replyMessageId("r1", "info@magnet.test")}`);
});

it("does not flag our own earlier reply that was sent before this draft", async () => {
  thread.mockResolvedValue({
    ok: true,
    messages: [
      m("m1", "<m1@acme>", "2026-10-01T10:00:00Z"),
      m("ours", "<ours@x>", "2026-10-01T10:30:00Z", "info@magnetmarketingseo.com"),
    ],
  });
  expect(await sendEmailReply("r1", edits, "u1")).toEqual({ ok: true });
});

it("rejects a subject with a line break", async () => {
  const out = await sendEmailReply("r1", { ...edits, subject: "Re: x\r\nBcc: evil@x.com" }, "u1");
  expect(out).toMatchObject({ ok: false, code: "INVALID" });
  expect(send).not.toHaveBeenCalled();
});

it("logs the send without recipient addresses (clients can read the activity feed)", async () => {
  await sendEmailReply("r1", edits, "u1");
  const meta = JSON.parse(db.activityLog.create.mock.calls[0][0].data.metadata);
  expect(meta).toEqual({ taskId: "t1", replyId: "r1" });
});

describe("reconcileSending", () => {
  const stale = { ...ROW, status: "SENDING", updatedAt: new Date(Date.now() - 5 * 60_000) };

  it("marks SENT when our Message-ID is in the thread", async () => {
    db.emailReply.findUnique.mockResolvedValue(stale);
    thread.mockResolvedValue({ ok: true, messages: [{ ...m("g9", replyMessageId("r1", "info@magnet.test"), "2026-10-02T00:00:00Z"), fromEmail: "info@magnetmarketingseo.com" }] });
    await reconcileSending("r1");
    expect(db.emailReply.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", status: "SENDING" },
      data: expect.objectContaining({ status: "SENT", sentMessageId: "g9" }),
    });
  });

  it("goes back to READY when the thread shows it never went out", async () => {
    db.emailReply.findUnique.mockResolvedValue(stale);
    thread.mockResolvedValue({ ok: true, messages: [m("m1", "<m1@acme>", "2026-10-01T10:00:00Z")] });
    await reconcileSending("r1");
    expect(db.emailReply.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", status: "SENDING" },
      data: expect.objectContaining({ status: "READY", error: expect.stringMatching(/wasn't sent/i) }),
    });
  });

  it("leaves a fresh SENDING row alone", async () => {
    db.emailReply.findUnique.mockResolvedValue({ ...stale, updatedAt: new Date() });
    await reconcileSending("r1");
    expect(db.emailReply.updateMany).not.toHaveBeenCalled();
  });
});

it("leaves a task outside New where it is", async () => {
  db.task.findUnique.mockResolvedValue({ id: "t1", projectId: "p1", subprojectId: "s1", column: { name: "In Progress" }, project: { agencyId: "agency_magnet" } });
  await sendEmailReply("r1", edits, "u1");
  expect(db.task.update).not.toHaveBeenCalled();
});

it("rejects an invalid address", async () => {
  const out = await sendEmailReply("r1", { ...edits, cc: ["not-an-email"] }, "u1");
  expect(out).toMatchObject({ ok: false, code: "INVALID" });
  expect(send).not.toHaveBeenCalled();
});
