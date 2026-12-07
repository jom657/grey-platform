// "Coming up" tasks on the client report: open tasks in the client's project, on sub-projects switched
// to "Show on client report", due from today (UTC) through today + 30 days, both ends inclusive, minus
// the ones the agency hid. Raw titles (callers scrub). Empty when the agency doesn't have the Tasks
// feature. Always through tenantDb(agencyId).
import { tenantDb } from "@/lib/tenant/db";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { listHidden } from "./work-items";

export type ComingUpTask = { id: string; title: string; dueDate: string };

export const COMING_UP_DAYS = 30;
export const COMING_UP_LIMIT = 20;

export async function readComingUpTasks(agencyId: string, clientAccountId: string, now: Date = new Date()): Promise<ComingUpTask[]> {
  if (!(await agencyHasTasks(agencyId))) return [];
  const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const after = new Date(today.getTime() + (COMING_UP_DAYS + 1) * 86_400_000); // exclusive: today + 30 is included
  const [rows, hidden] = await Promise.all([
    tenantDb(agencyId).task.findMany({
      where: {
        completedAt: null,
        subproject: { showOnReport: true },
        project: { clientAccountId },
        dueDate: { gte: today, lt: after },
      },
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
      select: { id: true, title: true, dueDate: true },
    }),
    listHidden(agencyId, clientAccountId),
  ]);
  return rows
    .filter((r) => r.dueDate && !hidden.has(`TASK:${r.id}`))
    .slice(0, COMING_UP_LIMIT)
    .map((r) => ({ id: r.id, title: r.title, dueDate: r.dueDate!.toISOString().slice(0, 10) }));
}
