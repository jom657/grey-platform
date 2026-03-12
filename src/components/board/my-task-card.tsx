"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Card } from "@/components/ui/card";
import { useBoardStore } from "@/stores/board-store";
import { Calendar, CheckSquare, FolderOpen, AlertTriangle, LayoutDashboard } from "lucide-react";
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
  subproject: { id: string; name: string } | null;
  assignees: { id: string; name: string | null; email: string; image: string | null }[];
  creator: { id: string; name: string | null; email: string; image: string | null };
  subtasks: { id: string; completed: boolean }[];
  comments: { id: string }[];
}

interface MyTaskCardProps {
  task: MyTaskWithProject;
}

const priorityConfig: Record<Priority, { dot: string; label: string; badge: string }> = {
  LOW:    { dot: "bg-green-500",  label: "low",    badge: "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300" },
  MEDIUM: { dot: "bg-yellow-500", label: "medium", badge: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300" },
  HIGH:   { dot: "bg-orange-500", label: "high",   badge: "bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300" },
  URGENT: { dot: "bg-red-500",    label: "urgent", badge: "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300" },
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

  const pc = priorityConfig[task.priority];

  return (
    <Card
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`px-3 py-2.5 cursor-pointer hover:bg-muted/50 transition-colors ${
        isDragging ? "opacity-50" : ""
      } ${allMySubtasksDone ? "border-green-500 dark:border-green-500" : ""}`}
      onClick={() => openTaskModal(task.id)}
    >
      {/* Row 1: Priority dot + Title + Priority badge */}
      <div className="flex items-start gap-2 min-w-0">
        <div className={`h-2 w-2 rounded-full shrink-0 mt-1.5 ${pc.dot}`} />
        <span className="text-sm font-medium flex-1 leading-snug">{task.title}</span>
        <span className={`text-[10px] font-medium shrink-0 px-1.5 py-0.5 rounded ${pc.badge}`}>
          {pc.label}
        </span>
      </div>

      {/* Row 2: Project → Board */}
      <div className="flex items-center gap-1 mt-1.5 text-[11px] text-muted-foreground pl-4">
        <Link
          href={`/projects/${task.projectId}`}
          className="inline-flex items-center gap-1 hover:text-foreground transition-colors shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <FolderOpen className="h-3 w-3 shrink-0" />
          <span className="max-w-[130px] truncate">{task.project.name}</span>
        </Link>
        {task.subproject && (
          <>
            <span className="text-muted-foreground/40">›</span>
            <Link
              href={`/projects/${task.projectId}/${task.subproject.id}`}
              className="inline-flex items-center gap-1 hover:text-foreground transition-colors shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <LayoutDashboard className="h-3 w-3 shrink-0" />
              <span className="max-w-[100px] truncate">{task.subproject.name}</span>
            </Link>
          </>
        )}
      </div>

      {/* Row 3: Date + Subtasks (left) | Assignees (right) */}
      <div className="flex items-center justify-between mt-1.5 gap-2 pl-4">
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          {dueDateObj && (
            <span className={`inline-flex items-center gap-0.5 ${isOverdue ? "text-red-500" : ""}`}>
              {isOverdue ? <AlertTriangle className="h-3 w-3" /> : <Calendar className="h-3 w-3" />}
              {format(dueDateObj, "MMM d")}
            </span>
          )}

          {totalSubtasks > 0 && (
            <>
              {dueDateObj && <span className="text-muted-foreground/40">·</span>}
              <span className={`inline-flex items-center gap-0.5 ${allMySubtasksDone ? "text-green-500" : ""}`}>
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
