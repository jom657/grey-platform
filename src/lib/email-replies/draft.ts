// Draft lifecycle: request (supersede + enqueue) and run (sidecar → READY / FAILED).
// Nothing here sends email.
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { isWhiteLabelTask } from "@/lib/agencies/agency";
import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { buildDraftContext } from "@/lib/email-replies/context";
import { buildDraftPrompt, parseDraft } from "@/lib/email-replies/prompt";
import { enqueueDraft } from "@/lib/email-replies/queue";

export const DRAFT_SKILL = "email-reply";
const ACTIVE = ["DRAFTING", "READY"] as const;

export async function requestDraft(
  taskId: string,
  opts: { note?: string | null; userId?: string | null }
): Promise<{ replyId: string }> {
  const task = await prisma.task.findUnique({ where: { id: taskId }, select: { sourceThreadId: true } });
  if (!task?.sourceThreadId) throw new Error("This task is not an email task");
  if (await isWhiteLabelTask(taskId)) throw new Error("White label client: replies can't be sent from MagnetOS");
  const threadId = task.sourceThreadId;
  const created = await prisma.$transaction(async (tx) => {
    await tx.emailReply.updateMany({
      where: { taskId, status: { in: [...ACTIVE] } },
      data: { status: "SUPERSEDED" },
    });
    return tx.emailReply.create({
      data: {
        taskId,
        threadId,
        status: "DRAFTING",
        note: opts.note?.trim() || null,
        createdById: opts.userId ?? null,
      },
      select: { id: true },
    });
  });
  await enqueueDraft(created.id);
  return { replyId: created.id };
}

/** Runs one draft. Only touches the row while it's still DRAFTING (discard / supersede win). */
export async function runDraft(replyId: string): Promise<void> {
  const row = await prisma.emailReply.findUnique({
    where: { id: replyId },
    select: { id: true, taskId: true, status: true, note: true },
  });
  if (!row || row.status !== "DRAFTING") return;
  try {
    const { ctx, recipients, inReplyToMessageId, subject } = await buildDraftContext(row.taskId, row.note);
    const out = await runSidecarPrompt({
      runId: `email-reply-${replyId}`,
      skillName: DRAFT_SKILL,
      prompt: buildDraftPrompt(ctx),
    });
    const draft = parseDraft(out);
    if (!draft) throw new Error("The agent's answer couldn't be read");
    await prisma.emailReply.updateMany({
      where: { id: replyId, status: "DRAFTING" },
      data: {
        status: "READY",
        to: recipients.to,
        cc: recipients.cc,
        subject: subject || draft.subject,
        body: draft.body,
        flags: draft.flags as Prisma.InputJsonValue,
        inReplyToMessageId,
        error: null,
      },
    });
  } catch (e) {
    await prisma.emailReply.updateMany({
      where: { id: replyId, status: "DRAFTING" },
      data: { status: "FAILED", error: `Couldn't draft yet, try again. (${e instanceof Error ? e.message : String(e)})` },
    });
  }
}
