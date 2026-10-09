import prisma from "@/lib/prisma";
import { ActivityTypes, logActivity } from "@/lib/activity";
import { getMuseBotUserId, MUSE_BOT_NAME } from "./bot-user";
import { MuseError } from "./http";
import { isDoneColumnName } from "./status";
import type { CompleteBody, NoteBody, StalledBody } from "./schemas";

// The only things Muse can change: move a task to its board's done column,
// and add comments (completion summary, note, "owner is stuck"). Titles,
// descriptions, assignees and deletes are out of reach by design.

async function loadTask(projectId: string, taskId: string) {
  const task = await prisma.task.findFirst({
    where: { id: taskId, projectId },
    select: {
      id: true,
      title: true,
      subprojectId: true,
      column: { select: { id: true, name: true } },
      assignees: { select: { id: true } },
      project: { select: { ownerId: true, name: true } },
    },
  });
  if (!task) throw new MuseError(404, "not_found", "Task not found");
  return task;
}

/** Owner + assignees, minus the bot itself, deduped. */
function recipients(task: Awaited<ReturnType<typeof loadTask>>, botId: string): string[] {
  return [...new Set([task.project.ownerId, ...task.assignees.map((a) => a.id)])].filter((id) => id !== botId);
}

async function notify(userIds: string[], taskId: string, title: string, message: string) {
  if (userIds.length === 0) return;
  await prisma.notification
    .createMany({
      data: userIds.map((userId) => ({ userId, taskId, type: "CUSTOM" as const, title, message: message.slice(0, 500) })),
    })
    .catch((e) => console.error("[muse] notify failed:", (e as Error).message));
}

export function formatCompletionComment(body: CompleteBody): string {
  const lines = [`${MUSE_BOT_NAME}: Marked done. ${body.summary}`];
  if (body.files.length) lines.push("", "Files:", ...body.files.map((f) => `- ${f}`));
  if (body.notes) lines.push("", `Notes: ${body.notes}`);
  return lines.join("\n");
}

export async function completeTask(projectId: string, taskId: string, body: CompleteBody) {
  const task = await loadTask(projectId, taskId);
  if (isDoneColumnName(task.column.name)) {
    return { ok: true, alreadyDone: true, task: task.title, status: "done" as const };
  }

  const doneColumn = await prisma.column.findFirst({
    where: { subprojectId: task.subprojectId, OR: ["done", "complete", "finished"].map((w) => ({ name: { contains: w, mode: "insensitive" as const } })) },
    orderBy: { position: "asc" },
    select: { id: true, name: true },
  });
  if (!doneColumn) throw new MuseError(409, "no_done_column", "This task's board has no Done column");

  const botId = await getMuseBotUserId();
  const top = await prisma.task.aggregate({ where: { columnId: doneColumn.id }, _max: { position: true } });

  await prisma.$transaction([
    prisma.task.update({
      where: { id: task.id },
      data: { columnId: doneColumn.id, position: (top._max.position ?? -1) + 1 },
    }),
    prisma.comment.create({ data: { taskId: task.id, authorId: botId, content: formatCompletionComment(body) } }),
  ]);

  logActivity({
    projectId,
    subprojectId: task.subprojectId,
    taskId: task.id,
    userId: botId,
    type: ActivityTypes.TASK_MOVED,
    metadata: { from: task.column.name, to: doneColumn.name, via: "muse" },
  });
  await notify(recipients(task, botId), task.id, `Client finished: ${task.title}`, `${task.project.name}: ${body.summary}`);

  return { ok: true, alreadyDone: false, task: task.title, status: "done" as const };
}

export async function addNote(projectId: string, taskId: string, body: NoteBody) {
  const task = await loadTask(projectId, taskId);
  const botId = await getMuseBotUserId();
  await prisma.comment.create({
    data: { taskId: task.id, authorId: botId, content: `${MUSE_BOT_NAME}: ${body.text}` },
  });
  logActivity({
    projectId,
    subprojectId: task.subprojectId,
    taskId: task.id,
    userId: botId,
    type: ActivityTypes.COMMENT_ADDED,
    metadata: { via: "muse" },
  });
  await notify(recipients(task, botId), task.id, `Client note: ${task.title}`, `${task.project.name}: ${body.text}`);
  return { ok: true, task: task.title };
}

export async function markStalled(projectId: string, taskId: string, body: StalledBody) {
  const task = await loadTask(projectId, taskId);
  const botId = await getMuseBotUserId();
  await prisma.comment.create({
    data: { taskId: task.id, authorId: botId, content: `${MUSE_BOT_NAME}: Owner needs help. ${body.reason}` },
  });
  logActivity({
    projectId,
    subprojectId: task.subprojectId,
    taskId: task.id,
    userId: botId,
    type: ActivityTypes.COMMENT_ADDED,
    metadata: { via: "muse", stalled: true },
  });
  await notify(
    recipients(task, botId),
    task.id,
    `Client needs help: ${task.title}`,
    `${task.project.name}: ${body.reason}`
  );
  return { ok: true, task: task.title, flagged: true };
}
