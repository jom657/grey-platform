"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Card } from "@/components/ui/card";
import { useBoardStore } from "@/stores/board-store";
import { Calendar, CheckSquare, FolderOpen, AlertTriangle } from "lucide-react";
import { format, isPast, isToday } from "date-fns";
import Link from "next/link";
import { Priority } from "@prisma/client";
import { UserAvatar } from "@/components/shared/user-avatar";

interface MyTaskWithProject {
  id: string;
  title: string;
  description: string | null;
  position: number;
  priority: Priority;
  dueDate: Date | null;
  columnId: string;
  projectId: string;
  creatorId: string;
  createdAt: Date;
  updatedAt: Date;
  project: { id: string; name: string; status: string };
  column: { id: string; name: string; color: string };
  assignees: { id: string; name: string | null; email: string; image: string | null }[];
  creator: { id: string; name: string | null; email: string; image: string | null };
  subtasks: { id: string; completed: boolean }[];
  comments: { id: string }[];
}

interface MyTaskCardProps {
  task: MyTaskWithProject;
}

const priorityDots: Record<Priority, string> = {
  LOW: "bg-green-500",
  MEDIUM: "bg-yellow-500",
  HIGH: "bg-orange-500",
  URGENT: "bg-red-500",
};

export function MyTaskCard({ task }: MyTaskCardProps) {
  const openTaskModal = useBoardStore((state) => state.openTaskModal);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({
      id: task.id,
      data: { type: "task", task },
    });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const completedSubtasks = task.subtasks?.filter((s) => s.completed).length || 0;
  const totalSubtasks = task.subtasks?.length || 0;
  const allMySubtasksDone = totalSubtasks > 0 && completedSubtasks === totalSubtasks;

  const dueDateObj = task.dueDate ? new Date(task.dueDate) : null;
  const isOverdue = dueDateObj && isPast(dueDateObj) && !isToday(dueDateObj);

  return (
    <Card
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`px-3 py-2 cursor-pointer hover:bg-muted/50 transition-colors ${
        isDragging ? "opacity-50" : ""
      } ${allMySubtasksDone ? "border-green-500 dark:border-green-500" : ""}`}
      onClick={() => openTaskModal(task.id)}
    >
      {/* Row 1: Priority dot + Title + Priority label */}
      <div className="flex items-center gap-2 min-w-0">
        <div className={`h-2 w-2 rounded-full shrink-0 ${priorityDots[task.priority]}`} />
        <span className="text-sm font-medium truncate flex-1">{task.title}</span>
        <span className={`text-[10px] font-medium shrink-0 px-1.5 py-0.5 rounded ${
          task.priority === "URGENT"
            ? "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300"
            : task.priority === "HIGH"
            ? "bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300"
            : task.priority === "MEDIUM"
            ? "bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300"
            : "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300"
        }`}>
          {task.priority.toLowerCase()}
        </span>
      </div>

      {/* Row 2: Project + date + subtask count (left) | Assignees (right) */}
      <div className="flex items-center justify-between mt-1.5 gap-2 min-w-0">
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground min-w-0">
          <Link
            href={`/projects/${task.projectId}`}
            className="inline-flex items-center gap-1 hover:text-foreground transition-colors truncate max-w-[100px] shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <FolderOpen className="h-3 w-3 shrink-0" />
            <span className="truncate">{task.project.name}</span>
          </Link>

          {dueDateObj && (
            <>
              <span className="text-muted-foreground/40">·</span>
              <span className={`inline-flex items-center gap-0.5 shrink-0 ${isOverdue ? "text-red-500" : ""}`}>
                {isOverdue ? <AlertTriangle className="h-3 w-3" /> : <Calendar className="h-3 w-3" />}
                {format(dueDateObj, "MMM d")}
              </span>
            </>
          )}

          {totalSubtasks > 0 && (
            <>
              <span className="text-muted-foreground/40">·</span>
              <span className={`inline-flex items-center gap-0.5 shrink-0 ${allMySubtasksDone ? "text-green-500" : ""}`}>
                <CheckSquare className="h-3 w-3" />
                {completedSubtasks}/{totalSubtasks}
              </span>
            </>
          )}
        </div>

        {/* Assignee avatars */}
        {task.assignees && task.assignees.length > 0 && (
          <div className="flex -space-x-1.5 shrink-0">
            {task.assignees.slice(0, 3).map((assignee) => (
              <UserAvatar
                key={assignee.id}
                name={assignee.name}
                image={assignee.image}
                className="h-5 w-5 ring-2 ring-background text-[9px]"
              />
            ))}
            {task.assignees.length > 3 && (
              <div className="h-5 w-5 rounded-full bg-muted ring-2 ring-background flex items-center justify-center">
                <span className="text-[9px] font-medium text-muted-foreground">
                  +{task.assignees.length - 3}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
