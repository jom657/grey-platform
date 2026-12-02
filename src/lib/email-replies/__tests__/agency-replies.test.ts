/**
 * @jest-environment node
 *
 * Task E2: email-task replies are no longer refused for white-label clients.
 * A reply goes out as the task's project's agency, from that agency's own
 * Gmail (the mailbox the thread is in), in its brand, and only once its client
 * email is on. Two agencies: Magnet and Bravo.
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    emailReply: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    task: { findUnique: jest.fn(), update: jest.fn() },
    column: { findFirst: jest.fn() },
    activityLog: { create: jest.fn() },
    agency: { findUnique: jest.fn(), updateMany: jest.fn() },
  },
}));
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
jest.mock("@/lib/email-replies/queue", () => ({ enqueueDraft: jest.fn() }));
jest.mock("@/lib/email-replies/gmail", () => ({
  ...jest.requireActual("@/lib/email-replies/gmail"),
  readThread: jest.fn(async () => ({ ok: false, reason: "no_scope" })),
  sendGmailReply: jest.fn(async () => ({ id: "gm-1" })),
  inboxAddress: jest.fn(),
}));
jest.mock("@/lib/platform/sender", () => ({ pickSender: jest.fn() }));
jest.mock("@/lib/agencies/recipients", () => ({ findBlockedRecipients: jest.fn(async () => new Set()) }));

import prisma from "@/lib/prisma";
import { requestDraft } from "@/lib/email-replies/draft";
import { inboxAddress, readThread, sendGmailReply } from "@/lib/email-replies/gmail";
import { sendEmailReply } from "@/lib/email-replies/send";
import { pickSender } from "@/lib/platform/sender";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { findBlockedRecipients } from "@/lib/agencies/recipients";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const send = sendGmailReply as jest.Mock;
const pick = pickSender as jest.Mock;
const MAGNET = "agency_magnet";
const BRAVO = "E2_agency_bravo";
const PROJECT_OF: Record<string, { projectId: string; agencyId: string }> = {
  E2_task_bravo: { projectId: "E2_project_bravo", agencyId: BRAVO },
  E2_task_magnet: { projectId: "E2_project_magnet", agencyId: MAGNET },
};
const MAILBOX: Record<string, string> = { [BRAVO]: "hello@bravo.test", [MAGNET]: "info@magnet.test" };
const BRAND: Record<string, string> = { [BRAVO]: "Bravo Digital", [MAGNET]: "Magnet House" };
const edits = { to: ["owner@bravo-client.test"], cc: [], subject: "Re: Site", body: "On it." };
const PAST = new Date("2026-01-01T00:00:00Z");
let agencyRows: Record<string, { replyToEmail: string | null; clientEmailStartsAt: Date | null }>;
const ENV = { ...process.env };

function rowFor(taskId: string) {
  return { id: "E2_reply", taskId, threadId: "th1", status: "READY", inReplyToMessageId: null, createdAt: new Date() };
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...ENV, OUTBOUND_MODE: "live" };
  agencyRows = {
    [BRAVO]: { replyToEmail: "team@bravo.test", clientEmailStartsAt: PAST },
    [MAGNET]: { replyToEmail: "hello@magnet.test", clientEmailStartsAt: PAST },
  };
  db.emailReply.updateMany.mockResolvedValue({ count: 1 });
  db.emailReply.update.mockResolvedValue({});
  db.task.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
    const p = PROJECT_OF[where.id];
    return p
      ? { id: where.id, projectId: p.projectId, subprojectId: "s", sourceThreadId: "th1", column: { name: "New" }, project: { agencyId: p.agencyId } }
      : null;
  });
  db.column.findFirst.mockResolvedValue(null);
  db.activityLog.create.mockResolvedValue({});
  db.agency.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => agencyRows[where.id] ?? null);
  db.agency.updateMany.mockResolvedValue({ count: 1 });
  (inboxAddress as jest.Mock).mockImplementation(async (agencyId: string) => MAILBOX[agencyId] ?? null);
  // The project's own agency, with its own Gmail.
  pick.mockImplementation(async ({ projectId }: { projectId: string }) => {
    const agencyId = Object.values(PROJECT_OF).find((p) => p.projectId === projectId)!.agencyId;
    return {
      kind: "AGENCY_GMAIL",
      agencyId,
      sender: { fromEmail: MAILBOX[agencyId], fromName: BRAND[agencyId] },
      fromName: BRAND[agencyId],
      replyTo: agencyRows[agencyId].replyToEmail,
    };
  });
});
afterAll(() => {
  process.env = ENV;
});

function raw(): string {
  return send.mock.calls[0][0].raw as string;
}

it("a white-label agency's client gets the reply from that agency's own mailbox, in its brand", async () => {
  db.emailReply.findUnique.mockResolvedValue(rowFor("E2_task_bravo"));
  expect(await sendEmailReply("E2_reply", edits, "u1")).toEqual({ ok: true });
  expect(pick).toHaveBeenCalledWith({ projectId: "E2_project_bravo" });
  expect(send.mock.calls[0][0].agencyId).toBe(BRAVO);
  expect(readThread).toHaveBeenCalledWith("th1", BRAVO);
  expect(raw()).toMatch(/^From: Bravo Digital <hello@bravo\.test>/m);
  expect(raw()).toContain("Message-ID: <reply-E2_reply@bravo.test>");
  expect(raw()).not.toMatch(/magnet/i);
});

it("Magnet's task goes out of Magnet's mailbox, never agency B's", async () => {
  db.emailReply.findUnique.mockResolvedValue(rowFor("E2_task_magnet"));
  expect(await sendEmailReply("E2_reply", edits, "u1")).toEqual({ ok: true });
  expect(send.mock.calls[0][0].agencyId).toBe(MAGNET);
  expect(raw()).toMatch(/^From: Magnet House <info@magnet\.test>/m);
});

it("nothing goes out before the agency's clientEmailStartsAt", async () => {
  agencyRows[BRAVO].clientEmailStartsAt = new Date(Date.now() + 3 * 24 * 3600_000);
  db.emailReply.findUnique.mockResolvedValue(rowFor("E2_task_bravo"));
  const r = await sendEmailReply("E2_reply", edits, "u1");
  expect(r).toMatchObject({ ok: false, code: "INVALID", error: expect.stringMatching(/isn't on/) });
  expect(send).not.toHaveBeenCalled();
  expect(db.emailReply.updateMany).not.toHaveBeenCalled();
});

it("the first time an agency could send, its 7-day notice starts and the reply is held", async () => {
  agencyRows[BRAVO].clientEmailStartsAt = null;
  db.emailReply.findUnique.mockResolvedValue(rowFor("E2_task_bravo"));
  const r = await sendEmailReply("E2_reply", edits, "u1");
  expect(r).toMatchObject({ ok: false });
  expect(db.agency.updateMany).toHaveBeenCalledWith({
    where: { id: BRAVO, clientEmailStartsAt: null },
    data: { clientEmailStartsAt: expect.any(Date) },
  });
  expect(send).not.toHaveBeenCalled();
});

it("an agency on the grey account can't reply (the thread isn't in the grey mailbox)", async () => {
  pick.mockResolvedValue({ kind: "GREY_AS_AGENCY", agencyId: BRAVO, sender: {}, fromName: "Bravo Digital", replyTo: "team@bravo.test" });
  db.emailReply.findUnique.mockResolvedValue(rowFor("E2_task_bravo"));
  const r = await sendEmailReply("E2_reply", edits, "u1");
  expect(r).toMatchObject({ ok: false, code: "INVALID", error: expect.stringMatching(/own Gmail/) });
  expect(send).not.toHaveBeenCalled();
});

it("no sender (NONE) → refused, no fallback", async () => {
  pick.mockResolvedValue({ kind: "NONE", reason: "Agency Gmail is broken: reconnect it" });
  db.emailReply.findUnique.mockResolvedValue(rowFor("E2_task_bravo"));
  const r = await sendEmailReply("E2_reply", edits, "u1");
  expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/broken/) });
  expect(send).not.toHaveBeenCalled();
});

it("OUTBOUND_MODE=off refuses before any sender or mailbox is resolved", async () => {
  process.env.OUTBOUND_MODE = "off";
  db.emailReply.findUnique.mockResolvedValue(rowFor("E2_task_bravo"));
  await expect(sendEmailReply("E2_reply", edits, "u1")).rejects.toBeInstanceOf(OutboundBlockedError);
  expect(pick).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it("requestDraft no longer refuses a white-label agency's task", async () => {
  db.task.findUnique.mockResolvedValue({ sourceThreadId: "th1" });
  const tx = { emailReply: { updateMany: jest.fn(), create: jest.fn(async () => ({ id: "E2_reply" })) } };
  (prisma as unknown as { $transaction: unknown }).$transaction = jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx));
  await expect(requestDraft("E2_task_bravo", {})).resolves.toEqual({ replyId: "E2_reply" });
});

it("refuses a reply when a recipient is another agency's client (checked against the project's agency)", async () => {
  (findBlockedRecipients as jest.Mock).mockResolvedValueOnce(new Set(["owner@magnet-client.test"]));
  db.emailReply.findUnique.mockResolvedValue(rowFor("E2_task_bravo"));
  const r = await sendEmailReply("E2_reply", { ...edits, cc: ["owner@magnet-client.test"] }, "u1");
  expect(r).toMatchObject({ ok: false, code: "INVALID", error: expect.stringMatching(/Another agency's client/) });
  expect(findBlockedRecipients).toHaveBeenCalledWith(["owner@bravo-client.test", "owner@magnet-client.test"], BRAVO);
  expect(send).not.toHaveBeenCalled();
  expect(db.emailReply.updateMany).not.toHaveBeenCalled();
});

it("sends nothing when the recipient lookup fails", async () => {
  (findBlockedRecipients as jest.Mock).mockRejectedValueOnce(new Error("db down"));
  db.emailReply.findUnique.mockResolvedValue(rowFor("E2_task_bravo"));
  const r = await sendEmailReply("E2_reply", edits, "u1");
  expect(r).toMatchObject({ ok: false, code: "SEND_FAILED" });
  expect(send).not.toHaveBeenCalled();
});
