import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getMyTasks } from "@/actions/tasks";
import { MyTasksBoard } from "@/components/board/my-tasks-board";
import { TaskModal } from "@/components/task/task-modal";
import { CheckSquare } from "lucide-react";

export default async function MyTasksPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const columns = await getMyTasks();

  const totalTasks = columns.reduce((sum, col) => sum + col.tasks.length, 0);

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center justify-between border-b px-6 py-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <CheckSquare className="h-6 w-6 text-primary" />
            My Tasks
          </h1>
          <p className="text-sm text-muted-foreground">
            {totalTasks === 0
              ? "No tasks assigned to you"
              : `${totalTasks} task${totalTasks !== 1 ? "s" : ""} assigned to you across ${columns.filter((c) => c.tasks.length > 0).length} status${columns.filter((c) => c.tasks.length > 0).length !== 1 ? "es" : ""}`}
          </p>
        </div>
      </div>

      {/* Board */}
      <div className="flex-1 overflow-hidden">
        <MyTasksBoard initialColumns={columns} />
      </div>

      {/* Task modal — filter subtasks to only this user's assigned ones */}
      <TaskModal projectMembers={[]} projectId="" filterSubtasksToUserId={session.user.id} />
    </div>
  );
}
