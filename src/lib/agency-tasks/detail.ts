// Reads one agency task with its comments and links, all through tenantDb(agencyId). A task that
// isn't in one of this agency's client projects is AgencyTaskNotFound. Team-side extras
// (attachments, subtasks) are only counted, with separate queries.
import { tenantDb } from "@/lib/tenant/db";
import { AgencyTaskNotFound, type AgencyTaskRow } from "./board";
import { assertProjectTask } from "./project";

export type AgencyTaskDetail = {
  task: AgencyTaskRow & { clientAccountId: string };
  comments: { id: string; body: string; createdAt: Date; authorId: string }[];
  links: { id: string; url: string; title: string | null }[];
  subproject: { id: string; name: string };
  /** The project's sub-projects in position order, for the move select. */
  siblings: { id: string; name: string }[];
  extras: { attachments: number; subtasks: number };
};

export async function readAgencyTaskDetail(agencyId: string, taskId: string): Promise<AgencyTaskDetail> {
  const place = await assertProjectTask(agencyId, taskId);
  const db = tenantDb(agencyId);
  const [t, comments, links, hidden, siblings, attachments, subtasks] = await Promise.all([
    db.task.findFirst({
      where: { id: taskId },
      select: { id: true, title: true, description: true, priority: true, dueDate: true, position: true, columnId: true, completedAt: true },
    }),
    db.comment.findMany({ where: { taskId }, orderBy: { createdAt: "asc" }, select: { id: true, content: true, createdAt: true, authorId: true } }),
    db.taskLink.findMany({ where: { taskId }, orderBy: { position: "asc" }, select: { id: true, url: true, title: true } }),
    db.clientWorkHidden.findFirst({ where: { kind: "TASK", refId: taskId }, select: { refId: true } }),
    db.subproject.findMany({ where: { projectId: place.projectId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, name: true } }),
    db.attachment.count({ where: { taskId } }),
    db.subtask.count({ where: { taskId } }),
  ]);
  if (!t) throw new AgencyTaskNotFound();
  const subproject = siblings.find((s) => s.id === place.subprojectId);
  if (!subproject) throw new AgencyTaskNotFound();
  return {
    task: { ...t, commentCount: comments.length, linkCount: links.length, onReport: !hidden, clientAccountId: place.clientAccountId },
    comments: comments.map((c) => ({ id: c.id, body: c.content, createdAt: c.createdAt, authorId: c.authorId })),
    links,
    subproject,
    siblings,
    extras: { attachments, subtasks },
  };
}
