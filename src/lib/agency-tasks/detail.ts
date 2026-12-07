// Reads one agency task with its comments and links, all through tenantDb(agencyId). A task that
// isn't on one of this agency's boards is AgencyTaskNotFound.
import { tenantDb } from "@/lib/tenant/db";
import { AgencyTaskNotFound, assertAgencyBoardTask, type AgencyTaskRow } from "./board";

export type AgencyTaskDetail = {
  task: AgencyTaskRow & { clientAccountId: string };
  comments: { id: string; body: string; createdAt: Date; authorId: string }[];
  links: { id: string; url: string; title: string | null }[];
};

export async function readAgencyTaskDetail(agencyId: string, taskId: string): Promise<AgencyTaskDetail> {
  const place = await assertAgencyBoardTask(agencyId, taskId);
  const db = tenantDb(agencyId);
  const [t, comments, links, hidden] = await Promise.all([
    db.task.findFirst({
      where: { id: taskId },
      select: { id: true, title: true, description: true, priority: true, dueDate: true, position: true, columnId: true, completedAt: true },
    }),
    db.comment.findMany({ where: { taskId }, orderBy: { createdAt: "asc" }, select: { id: true, content: true, createdAt: true, authorId: true } }),
    db.taskLink.findMany({ where: { taskId }, orderBy: { position: "asc" }, select: { id: true, url: true, title: true } }),
    db.clientWorkHidden.findFirst({ where: { kind: "TASK", refId: taskId }, select: { refId: true } }),
  ]);
  if (!t) throw new AgencyTaskNotFound();
  return {
    task: { ...t, commentCount: comments.length, linkCount: links.length, onReport: !hidden, clientAccountId: place.clientAccountId },
    comments: comments.map((c) => ({ id: c.id, body: c.content, createdAt: c.createdAt, authorId: c.authorId })),
    links,
  };
}
