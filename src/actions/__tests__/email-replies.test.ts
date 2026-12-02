/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/role-guards", () => ({ rejectIfClient: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    task: { findUnique: jest.fn() },
    emailReply: { findMany: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
    user: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/email-replies/draft", () => ({ requestDraft: jest.fn(async () => ({ replyId: "r9" })) }));
jest.mock("@/lib/email-replies/send", () => ({
  sendEmailReply: jest.fn(async () => ({ ok: true })),
  reconcileSending: jest.fn(async () => undefined),
}));
jest.mock("@/lib/email-replies/gmail", () => ({
  ...jest.requireActual("@/lib/email-replies/gmail"),
  readThread: jest.fn(async () => ({ ok: false, reason: "no_scope" })),
  // Replies use the house agency's own Gmail connection (Task B0).
  isInboxConfigured: jest.fn(async () => true),
}));
jest.mock("@/lib/gmail", () => ({ encodeAddress: jest.fn(), encodeHeaderValue: jest.fn() }));

import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { requestDraft } from "@/lib/email-replies/draft";
import { sendEmailReply, reconcileSending } from "@/lib/email-replies/send";
import {
  getTaskEmailReplies,
  requestEmailReplyDraft,
  saveEmailReplyEdits,
  sendEmailReplyAction,
  discardEmailReply,
} from "@/actions/email-replies";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const guard = rejectIfClient as jest.Mock;
const edits = { to: ["bob@acme.com"], cc: [], subject: "Re: x", body: "Hi" };

beforeEach(() => {
  jest.clearAllMocks();
  guard.mockResolvedValue({ ok: true, role: "MEMBER", userId: "u1" });
  db.task.findUnique.mockResolvedValue({ id: "t1", projectId: "p1", sourceThreadId: "th1", sourceKind: "email", sourceUrl: "https://mail.google.com/x", project: { agencyId: "agency_magnet" } });
  db.emailReply.findMany.mockResolvedValue([]);
  db.emailReply.findUnique.mockResolvedValue({ id: "r1", taskId: "t1", status: "READY", task: { projectId: "p1" } });
  db.emailReply.updateMany.mockResolvedValue({ count: 1 });
  db.user.findMany.mockResolvedValue([]);
});

it("refuses CLIENT users on every action", async () => {
  guard.mockResolvedValue({ ok: false, error: "Forbidden" });
  const results = await Promise.all([
    getTaskEmailReplies("t1"),
    requestEmailReplyDraft("t1"),
    saveEmailReplyEdits("r1", edits),
    sendEmailReplyAction("r1", edits),
    discardEmailReply("r1"),
  ]);
  for (const r of results) expect(r).toMatchObject({ ok: false });
  expect(db.task.findUnique).not.toHaveBeenCalled();
  expect(db.emailReply.findMany).not.toHaveBeenCalled();
  expect(db.emailReply.updateMany).not.toHaveBeenCalled();
  expect(requestDraft).not.toHaveBeenCalled();
  expect(sendEmailReply).not.toHaveBeenCalled();
});

it("getTaskEmailReplies marks meeting-notes tasks ineligible", async () => {
  db.task.findUnique.mockResolvedValue({ id: "t1", projectId: "p1", sourceThreadId: "th1", sourceKind: "meeting-notes", sourceUrl: null, project: { agencyId: "agency_magnet" } });
  const r = await getTaskEmailReplies("t1");
  expect(r).toMatchObject({ ok: true, eligible: false });
});

it("getTaskEmailReplies returns the active draft, sent log and read-scope flag", async () => {
  db.emailReply.findMany.mockResolvedValue([
    { id: "r2", status: "SENT", to: ["a@b.com"], cc: [], subject: "Re", body: "old", flags: null, note: null, error: null, createdAt: new Date("2026-10-01"), sentAt: new Date("2026-10-01"), sentById: "u1" },
    { id: "r3", status: "READY", to: ["a@b.com"], cc: [], subject: "Re", body: "new", flags: ["check date"], note: null, error: null, createdAt: new Date("2026-10-02"), sentAt: null, sentById: null },
  ]);
  db.user.findMany.mockResolvedValue([{ id: "u1", name: "Jom" }]);
  const r = await getTaskEmailReplies("t1");
  expect(r).toMatchObject({
    ok: true,
    eligible: true,
    active: { id: "r3", flags: ["check date"] },
    sent: [{ id: "r2", sentByName: "Jom" }],
    readScope: false,
    gmailConfigured: true,
  });
});

it("older tasks without a recorded kind are not eligible (could be meeting notes)", async () => {
  db.task.findUnique.mockResolvedValue({ id: "t1", projectId: "p1", sourceThreadId: "th1", sourceKind: null, sourceUrl: null, project: { agencyId: "agency_magnet" } });
  expect(await getTaskEmailReplies("t1")).toMatchObject({ ok: true, eligible: false });
  expect(await requestEmailReplyDraft("t1")).toMatchObject({ ok: false });
  expect(requestDraft).not.toHaveBeenCalled();
});

it("times out a draft stuck in DRAFTING (worker gone)", async () => {
  const old = new Date(Date.now() - 15 * 60_000);
  const row = { id: "r5", status: "DRAFTING", to: [], cc: [], subject: "", body: "", flags: null, note: null, error: null, createdAt: old, updatedAt: old, sentAt: null, sentById: null };
  db.emailReply.findMany
    .mockResolvedValueOnce([row]) // the stuck-row check
    .mockResolvedValueOnce([{ ...row, status: "FAILED", error: "Drafting timed out. Try again." }]); // the read after
  const r = await getTaskEmailReplies("t1");
  expect(db.emailReply.updateMany).toHaveBeenCalledWith({
    where: { id: "r5", status: "DRAFTING" },
    data: { status: "FAILED", error: expect.stringMatching(/timed out/i) },
  });
  expect(r).toMatchObject({ ok: true, active: { id: "r5", status: "FAILED" } });
});

it("checks a SENDING row with reconcileSending", async () => {
  const old = new Date(Date.now() - 5 * 60_000);
  db.emailReply.findMany.mockResolvedValue([
    { id: "r6", status: "SENDING", to: [], cc: [], subject: "", body: "x", flags: null, note: null, error: null, createdAt: old, updatedAt: old, sentAt: null, sentById: null },
  ]);
  await getTaskEmailReplies("t1");
  expect(reconcileSending).toHaveBeenCalledWith("r6");
});

it("requestEmailReplyDraft passes the note and user", async () => {
  expect(await requestEmailReplyDraft("t1", "shorter")).toEqual({ ok: true, replyId: "r9" });
  expect(requestDraft).toHaveBeenCalledWith("t1", { note: "shorter", userId: "u1" });
});

it("requestEmailReplyDraft refuses meeting-notes tasks", async () => {
  db.task.findUnique.mockResolvedValue({ id: "t1", projectId: "p1", sourceThreadId: "th1", sourceKind: "meeting-notes", sourceUrl: null, project: { agencyId: "agency_magnet" } });
  expect(await requestEmailReplyDraft("t1")).toMatchObject({ ok: false });
  expect(requestDraft).not.toHaveBeenCalled();
});

it("sendEmailReplyAction passes the user and force flag through", async () => {
  await sendEmailReplyAction("r1", edits, { force: true });
  expect(sendEmailReply).toHaveBeenCalledWith("r1", edits, "u1", { force: true });
});

it("discardEmailReply only discards unsent drafts", async () => {
  await discardEmailReply("r1");
  expect(db.emailReply.updateMany).toHaveBeenCalledWith({
    where: { id: "r1", status: { in: ["DRAFTING", "READY", "FAILED"] } },
    data: { status: "DISCARDED" },
  });
});
