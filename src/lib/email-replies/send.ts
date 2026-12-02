// Send one approved reply into the client's Gmail thread. A person always clicks
// Send; the row is claimed atomically so it can only go out once, and a send whose
// outcome is unknown stays SENDING until the thread shows whether it went out.
import prisma from "@/lib/prisma";
import { isWhiteLabelTask } from "@/lib/agencies/agency";
import { buildReplyRaw, houseInboxAddress, readThread, sendGmailReply } from "@/lib/email-replies/gmail";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

export type ReplyEdits = { to: string[]; cc: string[]; subject: string; body: string };
export type SendResult =
  | { ok: true }
  | {
      ok: false;
      code: "NOT_READY" | "ALREADY_SENT" | "NEWER_MESSAGE" | "INVALID" | "SEND_FAILED";
      error: string;
      newer?: { from: string; date: string };
    };

const EMAIL = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** A SENDING row older than this is checked against the thread (the process may have died). */
export const STALE_SENDING_MS = 2 * 60 * 1000;

/** Our Message-ID for a reply: how a send of unknown outcome is found in the thread. */
export const replyMessageId = (replyId: string) => `<reply-${replyId}@magnetmarketingseo.com>`;

function validate(e: ReplyEdits): string | null {
  if (!e.to.length) return "Add at least one recipient";
  const bad = [...e.to, ...e.cc].filter((a) => !EMAIL.test(a.trim()));
  if (bad.length) return `Not a valid email address: ${bad.join(", ")}`;
  if (/[\r\n]/.test(e.subject)) return "The subject can't contain line breaks";
  if (!e.subject.trim() || e.subject.length > 200) return "Subject must be 1-200 characters";
  if (!e.body.trim() || e.body.length > 20_000) return "Body must be 1-20,000 characters";
  return null;
}

/** Gmail said no (bad request, auth): the email certainly didn't go out. Anything else is unknown. */
function definitelyRejected(e: unknown): boolean {
  const err = e as { code?: unknown; status?: unknown; response?: { status?: unknown } };
  const status = [err.code, err.status, err.response?.status].find((s) => typeof s === "number") as number | undefined;
  return status !== undefined && status >= 400 && status < 500;
}

export async function sendEmailReply(
  replyId: string,
  edits: ReplyEdits,
  userId: string,
  opts: { force?: boolean } = {}
): Promise<SendResult> {
  for (const r of [...edits.to, ...edits.cc]) assertOutboundAllowed("email", r.trim());
  const row = await prisma.emailReply.findUnique({
    where: { id: replyId },
    select: { id: true, taskId: true, threadId: true, status: true, inReplyToMessageId: true, createdAt: true },
  });
  if (!row) return { ok: false, code: "NOT_READY", error: "Reply not found" };
  if (row.status === "SENT" || row.status === "SENDING") return { ok: false, code: "ALREADY_SENT", error: "This reply was already sent" };
  if (row.status !== "READY") return { ok: false, code: "NOT_READY", error: "This reply isn't ready to send" };
  // Sends straight through Gmail, past sendEmail's guard.
  if (await isWhiteLabelTask(row.taskId)) {
    return { ok: false, code: "INVALID", error: "White label client: replies can't be sent from here" };
  }

  const clean: ReplyEdits = {
    to: edits.to.map((a) => a.trim()).filter(Boolean),
    cc: edits.cc.map((a) => a.trim()).filter(Boolean),
    subject: edits.subject.trim(),
    body: edits.body.trim(),
  };
  const invalid = validate(clean);
  if (invalid) return { ok: false, code: "INVALID", error: invalid };

  // Anything in the thread after the draft was made (the client wrote again, or
  // someone already answered in Gmail). Earlier messages, ours included, are fine.
  const t = await readThread(row.threadId);
  const messages = t.ok ? t.messages : [];
  if (!opts.force && t.ok) {
    const newer = messages.filter((m) => m.date.getTime() > row.createdAt.getTime()).at(-1);
    if (newer)
      return {
        ok: false,
        code: "NEWER_MESSAGE",
        error: `The thread has a newer message (from ${newer.from}, ${newer.date.toISOString()})`,
        newer: { from: newer.from, date: newer.date.toISOString() },
      };
  }

  const claim = await prisma.emailReply.updateMany({
    where: { id: replyId, status: "READY" },
    data: { status: "SENDING", ...clean },
  });
  if (claim.count === 0) {
    const now = await prisma.emailReply.findUnique({ where: { id: replyId }, select: { status: true } });
    return now?.status === "SENT" || now?.status === "SENDING"
      ? { ok: false, code: "ALREADY_SENT", error: "This reply was already sent" }
      : { ok: false, code: "NOT_READY", error: "This reply isn't ready to send" };
  }

  const references = messages.map((m) => m.rfcMessageId).filter((r): r is string => !!r);
  let sentId: string;
  try {
    // From = the connected house mailbox the reply goes out of.
    const fromEmail = (await houseInboxAddress()) ?? undefined;
    const sent = await sendGmailReply({
      threadId: row.threadId,
      raw: buildReplyRaw({
        ...clean,
        inReplyTo: row.inReplyToMessageId,
        references: references.length ? references : row.inReplyToMessageId ? [row.inReplyToMessageId] : [],
        messageId: replyMessageId(replyId),
        fromEmail,
      }),
    });
    sentId = sent.id;
  } catch (e) {
    if (definitelyRejected(e)) {
      await prisma.emailReply.update({ where: { id: replyId }, data: { status: "READY", error: `Couldn't send: ${msg(e)}` } });
      return { ok: false, code: "SEND_FAILED", error: `Couldn't send: ${msg(e)}` };
    }
    // Unknown outcome (timeout, network, 5xx): it may have gone out. Stay SENDING;
    // reconcileSending checks the thread for our Message-ID before it can be sent again.
    await prisma.emailReply
      .update({ where: { id: replyId }, data: { error: `Sending may have failed: ${msg(e)}` } })
      .catch(() => {});
    return {
      ok: false,
      code: "SEND_FAILED",
      error: "It may have been sent. We'll check the Gmail thread in a couple of minutes before it can be sent again.",
    };
  }

  // The email is out: from here nothing may make it sendable again.
  try {
    await prisma.emailReply.update({
      where: { id: replyId },
      data: { status: "SENT", sentMessageId: sentId, sentById: userId, sentAt: new Date(), error: null },
    });
  } catch (e) {
    console.error("[email-reply] sent, but saving SENT failed (reconcileSending will fix it):", e);
  }

  try {
    const task = await prisma.task.findUnique({
      where: { id: row.taskId },
      select: { id: true, projectId: true, subprojectId: true, column: { select: { name: true } } },
    });
    if (task) {
      if (task.column.name === "New") {
        const review = await prisma.column.findFirst({ where: { subprojectId: task.subprojectId, name: "In Review" }, select: { id: true } });
        if (review) await prisma.task.update({ where: { id: task.id }, data: { columnId: review.id } });
      }
      // No addresses: client portal users can read the project activity feed.
      await prisma.activityLog.create({
        data: {
          projectId: task.projectId,
          userId,
          type: "EMAIL_REPLY_SENT",
          metadata: JSON.stringify({ taskId: task.id, replyId }),
        },
      });
    }
  } catch (e) {
    console.error("[email-reply] post-send bookkeeping failed:", e);
  }
  return { ok: true };
}

/**
 * A row stuck in SENDING (outcome unknown, or the process died mid-send): once it's
 * older than STALE_SENDING_MS, look for our Message-ID in the thread. Found → SENT;
 * the thread readable and it isn't there → READY with a note; unreadable → READY
 * with a warning to check Gmail first.
 */
export async function reconcileSending(replyId: string): Promise<void> {
  const row = await prisma.emailReply.findUnique({
    where: { id: replyId },
    select: { id: true, threadId: true, status: true, updatedAt: true },
  });
  if (!row || row.status !== "SENDING" || Date.now() - row.updatedAt.getTime() < STALE_SENDING_MS) return;
  const t = await readThread(row.threadId);
  const ours = t.ok ? t.messages.find((m) => m.rfcMessageId === replyMessageId(replyId)) : undefined;
  await prisma.emailReply.updateMany({
    where: { id: replyId, status: "SENDING" },
    data: ours
      ? { status: "SENT", sentMessageId: ours.id, sentAt: ours.date, error: null }
      : {
          status: "READY",
          error: t.ok
            ? "It wasn't sent (not in the Gmail thread). Check it and send again."
            : "Couldn't confirm whether it was sent. Check the Gmail thread before sending again.",
        },
  });
}
