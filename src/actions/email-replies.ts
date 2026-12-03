"use server";

// Email reply drafts on email tasks (team only, never clients). Drafting runs in
// the background; sending always needs a person's click.
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { isInboxConfigured, isOwnAddress, readThread } from "@/lib/email-replies/gmail";
import { requestDraft } from "@/lib/email-replies/draft";
import { reconcileSending, sendEmailReply, type ReplyEdits, type SendResult } from "@/lib/email-replies/send";

/** A draft still DRAFTING after this has lost its job (worker or process gone). */
const DRAFT_TIMEOUT_MS = 10 * 60 * 1000;

type Fail = { ok: false; error: string };

export type EmailReplyView = {
  id: string;
  status: string;
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  flags: string[];
  note: string | null;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
  sentByName: string | null;
};

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
// Only tasks the inbox route recorded as a client email. Older tasks (no kind)
// could be meeting notes, whose thread is not a client conversation.
const eligibleTask = (t: { sourceThreadId: string | null; sourceKind: string | null } | null) =>
  !!t?.sourceThreadId && t.sourceKind === "email";

async function loadTask(taskId: string) {
  return prisma.task.findUnique({
    where: { id: taskId },
    select: { id: true, projectId: true, sourceThreadId: true, sourceKind: true, sourceUrl: true, project: { select: { agencyId: true } } },
  });
}

export async function getTaskEmailReplies(taskId: string): Promise<
  | {
      ok: true;
      eligible: boolean;
      active: EmailReplyView | null;
      sent: EmailReplyView[];
      newClientMessage: { from: string; date: string } | null;
      gmailUrl: string | null;
      readScope: boolean;
      readReason?: "not_configured" | "no_scope" | "error" | null;
      gmailConfigured: boolean;
    }
  | Fail
> {
  const who = await rejectIfClient();
  if (!who.ok) return { ok: false, error: who.error };
  const task = await loadTask(taskId);
  if (!task) return { ok: false, error: "Task not found" };
  // The project's agency's own mailbox (E2), never another agency's.
  const gmailConfigured = await isInboxConfigured(task.project.agencyId);
  if (!eligibleTask(task))
    return { ok: true, eligible: false, active: null, sent: [], newClientMessage: null, gmailUrl: null, readScope: false, gmailConfigured };

  await settleStuckRows(taskId);
  const [rows, thread] = await Promise.all([
    prisma.emailReply.findMany({
      where: { taskId, status: { in: ["DRAFTING", "READY", "SENDING", "SENT", "FAILED"] } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        status: true,
        to: true,
        cc: true,
        subject: true,
        body: true,
        flags: true,
        note: true,
        error: true,
        createdAt: true,
        updatedAt: true,
        sentAt: true,
        sentById: true,
      },
    }),
    readThread(task.sourceThreadId!, task.project.agencyId),
  ]);
  const senderIds = [...new Set(rows.map((r) => r.sentById).filter((x): x is string => !!x))];
  const names = new Map(
    (senderIds.length ? await prisma.user.findMany({ where: { id: { in: senderIds } }, select: { id: true, name: true } }) : []).map(
      (u) => [u.id, u.name]
    )
  );
  const view = (r: (typeof rows)[number]): EmailReplyView => ({
    id: r.id,
    status: r.status,
    to: r.to,
    cc: r.cc,
    subject: r.subject,
    body: r.body,
    flags: Array.isArray(r.flags) ? (r.flags as unknown[]).filter((f): f is string => typeof f === "string") : [],
    note: r.note,
    error: r.error,
    createdAt: r.createdAt.toISOString(),
    sentAt: r.sentAt?.toISOString() ?? null,
    sentByName: r.sentById ? names.get(r.sentById) ?? null : null,
  });

  const activeRow = [...rows].reverse().find((r) => r.status === "DRAFTING" || r.status === "READY" || r.status === "FAILED" || r.status === "SENDING");
  const latest = rows.at(-1);
  let newClientMessage: { from: string; date: string } | null = null;
  if (thread.ok) {
    const lastClient = [...thread.messages].reverse().find((m) => m.fromEmail && !isOwnAddress(m.fromEmail));
    const since = latest ? (latest.sentAt ?? latest.createdAt).getTime() : 0;
    if (lastClient && latest && lastClient.date.getTime() > since && !activeRow)
      newClientMessage = { from: lastClient.from, date: lastClient.date.toISOString() };
  }

  return {
    ok: true,
    eligible: true,
    active: activeRow ? view(activeRow) : null,
    sent: rows.filter((r) => r.status === "SENT").map(view),
    newClientMessage,
    gmailUrl: task.sourceUrl,
    readScope: thread.ok,
    // "no_scope" = the mailbox's grant can't read mail (new sign-ins): "Reading email isn't enabled".
    readReason: thread.ok ? null : thread.reason,
    gmailConfigured,
  };
}

/** Stuck rows: DRAFTING whose job is gone → FAILED; SENDING of unknown outcome → checked against the thread. */
async function settleStuckRows(taskId: string) {
  const stuck = await prisma.emailReply.findMany({
    where: { taskId, status: { in: ["DRAFTING", "SENDING"] } },
    select: { id: true, status: true, updatedAt: true },
  });
  for (const r of stuck) {
    if (r.status === "SENDING") await reconcileSending(r.id).catch((e) => console.error("[email-reply] reconcile failed:", e));
    else if (r.status === "DRAFTING" && Date.now() - r.updatedAt.getTime() > DRAFT_TIMEOUT_MS)
      await prisma.emailReply.updateMany({
        where: { id: r.id, status: "DRAFTING" },
        data: { status: "FAILED", error: "Drafting timed out. Try again." },
      });
  }
}

export async function requestEmailReplyDraft(taskId: string, note?: string): Promise<{ ok: true; replyId: string } | Fail> {
  const who = await rejectIfClient();
  if (!who.ok) return { ok: false, error: who.error };
  const task = await loadTask(taskId);
  if (!eligibleTask(task)) return { ok: false, error: "Replies are only drafted for client email tasks" };
  try {
    const { replyId } = await requestDraft(taskId, { note: note ?? null, userId: who.userId });
    return { ok: true, replyId };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

export async function saveEmailReplyEdits(replyId: string, edits: ReplyEdits): Promise<{ ok: true } | Fail> {
  const who = await rejectIfClient();
  if (!who.ok) return { ok: false, error: who.error };
  const r = await prisma.emailReply.updateMany({
    where: { id: replyId, status: "READY" },
    data: { to: edits.to, cc: edits.cc, subject: edits.subject, body: edits.body },
  });
  return r.count ? { ok: true } : { ok: false, error: "This reply can't be edited any more" };
}

export async function sendEmailReplyAction(
  replyId: string,
  edits: ReplyEdits,
  opts: { force?: boolean } = {}
): Promise<SendResult | Fail> {
  const who = await rejectIfClient();
  if (!who.ok) return { ok: false, error: who.error };
  const res = await sendEmailReply(replyId, edits, who.userId, opts);
  if (res.ok) {
    const row = await prisma.emailReply.findUnique({ where: { id: replyId }, select: { task: { select: { projectId: true } } } });
    if (row) revalidatePath(`/projects/${row.task.projectId}`, "layout");
  }
  return res;
}

export async function discardEmailReply(replyId: string): Promise<{ ok: true } | Fail> {
  const who = await rejectIfClient();
  if (!who.ok) return { ok: false, error: who.error };
  const r = await prisma.emailReply.updateMany({
    where: { id: replyId, status: { in: ["DRAFTING", "READY", "FAILED"] } },
    data: { status: "DISCARDED" },
  });
  return r.count ? { ok: true } : { ok: false, error: "This reply can't be discarded" };
}
