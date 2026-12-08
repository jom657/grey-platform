import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { listPortalTasks } from "@/actions/portal-tasks";
import { PortalTaskList } from "@/components/portal/tasks/PortalTaskList";
import { parseTaskFilters } from "@/components/portal/tasks/portal-task-filters";

export const metadata = { title: "Tasks" };

export default async function PortalTasksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  if (!(await agencyHasTasks(me.agencyId))) notFound();
  const filters = parseTaskFilters(await searchParams);
  const res = await listPortalTasks({
    clientAccountId: filters.client,
    subprojectId: filters.sp,
    assigneeId: filters.assignee,
    due: filters.due,
    includeDone: filters.done,
  });
  if (!res.ok) throw new Error(res.error);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight text-foreground">Tasks</h1>
      <p className="mb-4 text-sm text-muted-foreground">Open tasks across all your clients.</p>
      <PortalTaskList
        tasks={res.tasks}
        people={res.people}
        staff={res.staff}
        clients={res.clients}
        subprojects={res.subprojects}
        filters={{ ...filters, client: res.clientAccountId ?? undefined, sp: res.subprojectId ?? undefined }}
        meId={me.canWrite ? me.userId : null}
      />
    </div>
  );
}
