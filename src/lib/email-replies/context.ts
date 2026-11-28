// Everything the reply drafter needs for one email task, gathered by MagnetOS.
import prisma from "@/lib/prisma";
import { buildClientContext } from "@/lib/clients/brain-context";
import { readThread, replyAllRecipients, replySubject } from "@/lib/email-replies/gmail";
import type { DraftContext } from "@/lib/email-replies/prompt";
import { houseBrandName } from "@/lib/platform/brand";

const DONE = /\b(done|complete|completed)\b/i;
const DONE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const FOLLOW_UP = "📧 Follow-up email";

export function signOff(): string {
  // Unchanged for Magnet's clients: "<house name> SEO team".
  return `Best,\n${process.env.AGENCY_NAME || `${houseBrandName()} SEO`} team`;
}

export async function buildDraftContext(
  taskId: string,
  note: string | null
): Promise<{
  ctx: DraftContext;
  recipients: { to: string[]; cc: string[] };
  inReplyToMessageId: string | null;
  subject: string;
}> {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      title: true,
      description: true,
      sourceThreadId: true,
      sourceFromEmail: true,
      projectId: true,
      project: { select: { clientAccountId: true, clientAccount: { select: { businessName: true } } } },
      comments: { orderBy: { createdAt: "asc" }, select: { content: true, createdAt: true } },
    },
  });
  if (!task?.sourceThreadId) throw new Error("This task is not an email task");

  const [threadRes, others, sent, clientContext] = await Promise.all([
    readThread(task.sourceThreadId),
    prisma.task.findMany({
      where: { projectId: task.projectId, id: { not: task.id } },
      orderBy: { updatedAt: "desc" },
      take: 200,
      select: { title: true, updatedAt: true, column: { select: { name: true } } },
    }),
    prisma.emailReply.findMany({
      where: { taskId, status: "SENT" },
      orderBy: { sentAt: "asc" },
      select: { sentAt: true, body: true },
    }),
    task.project.clientAccountId ? buildClientContext(task.project.clientAccountId).catch(() => "") : Promise.resolve(""),
  ]);

  const thread = threadRes.ok ? threadRes.messages : null;
  const fallbackTo = task.sourceFromEmail ?? "";
  const r = replyAllRecipients(thread ?? [], fallbackTo);
  const since = Date.now() - DONE_WINDOW_MS;
  const followUps = task.comments.filter((c) => c.content.startsWith(FOLLOW_UP)).map((c) => c.content);

  return {
    ctx: {
      clientName: task.project.clientAccount?.businessName ?? "the client",
      clientContext,
      contactName: r.answers?.from.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || null,
      thread,
      fallbackEmail: [task.description ?? "", ...followUps].join("\n\n"),
      openTasks: others.filter((t) => !DONE.test(t.column.name)).map((t) => ({ title: t.title, column: t.column.name })),
      doneTasks: others
        .filter((t) => DONE.test(t.column.name) && t.updatedAt.getTime() >= since)
        .map((t) => ({ title: t.title, doneAt: t.updatedAt })),
      sentReplies: sent.filter((s) => s.sentAt).map((s) => ({ sentAt: s.sentAt!, body: s.body })),
      note,
      signOff: signOff(),
    },
    recipients: { to: r.to.filter(Boolean), cc: r.cc },
    inReplyToMessageId: r.answers?.rfcMessageId ?? null,
    subject: replySubject(r.answers?.subject || thread?.[0]?.subject || task.title),
  };
}
