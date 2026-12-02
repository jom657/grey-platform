import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getMyTasks } from "@/actions/tasks";
import { MyTasksBoard } from "@/components/board/my-tasks-board";
import { TaskModal } from "@/components/task/task-modal";
import { CheckSquare } from "lucide-react";
import { CompanyOnlyPage } from "@/components/shared/CompanyOnlyPage";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { groupMyTasks } from "@/lib/tasks/my-tasks-group";
import { Priority } from "@prisma/client";

const VALID_PRIORITIES: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

export default async function MyTasksPage({
  searchParams,
}: {
  searchParams: Promise<{ priority?: string; dueDate?: string; completion?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (await scopeIsWhiteLabel(await getAgencyScope())) return <CompanyOnlyPage />;

  const params = await searchParams;
  const page = await getMyTasks();
  const columns = groupMyTasks(page.items);
  const totalTasks = page.total;

  // Parse URL params into initial filter values
  const initialPriorities = params.priority
    ? (params.priority.split(",").filter((p) => VALID_PRIORITIES.includes(p as Priority)) as Priority[])
    : [];

  const validDueDates = ["all", "overdue", "today", "this_week", "no_date"] as const;
  const initialDueDate = validDueDates.includes(params.dueDate as never)
    ? (params.dueDate as (typeof validDueDates)[number])
    : "all";

  const validCompletion = ["all", "pending", "completed"] as const;
  const initialCompletion = validCompletion.includes(params.completion as never)
    ? (params.completion as (typeof validCompletion)[number])
    : "all";

  return (
    <div className="flex min-h-full flex-col md:h-full">
      {/* Header */}
      <div className="flex items-center justify-between border-b px-3 py-3 md:px-6 md:py-4">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold md:text-2xl">
            <CheckSquare className="h-6 w-6 text-primary" />
            My Tasks
          </h1>
          <p className="text-sm text-muted-foreground">
            {totalTasks === 0
              ? "No tasks assigned to you"
              : `${totalTasks} open task${totalTasks !== 1 ? "s" : ""} assigned to you`}
          </p>
        </div>
      </div>

      {/* Board */}
      <div className="flex-1 overflow-y-auto md:overflow-hidden">
        <MyTasksBoard
          initialColumns={columns}
          initialNextCursor={page.nextCursor}
          initialTotal={page.total}
          initialFilters={{
            priorities: initialPriorities,
            dueDateFilter: initialDueDate,
            completionFilter: initialCompletion,
          }}
        />
      </div>

      {/* Task modal — filter subtasks to only this user's assigned ones */}
      <TaskModal projectMembers={[]} projectId="" filterSubtasksToUserId={session.user.id} />
    </div>
  );
}
