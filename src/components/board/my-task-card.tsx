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

const priorityConfig: Record<Priority, { bar: string; label: string; textColor: string }> = {
  LOW:    { bar: "bg-green-500",  label: "Low",    textColor: "text-green-500" },
  MEDIUM: { bar: "bg-yellow-500", label: "Medium", textColor: "text-yellow-500" },
  HIGH:   { bar: "bg-orange-500", label: "High",   textColor: "text-orange-500" },
  URGENT: { bar: "bg-red-500",    label: "Urgent", textColor: "text-red-500" },
};

export function MyTaskCard({ task }: MyTaskCardProps) {
  const openTaskModal = useBoardStore((state) => state.openTaskModal);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: task.id, data: { type: "task", task } });

  const style = { transform: CSS.Transform.toString(transform), transition };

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
      onClick={() => openTaskModal(task.id)}
      className={[
        "group relative overflow-hidden cursor-pointer",
        "border-l-[3px] bg-card",
        "shadow-sm hover:shadow-md",
        "transition-all duration-200 hover:-translate-y-0.5",
        allMySubtasksDone
          ? "border-l-green-500 bg-green-500/[0.03]"
          : "border-l-muted-foreground/30",
        isDragging ? "opacity-50 scale-95" : "",
      ].join(" ")}
    >
      {/* Subtle top-right glow when done */}
      {allMySubtasksDone && (
        <div className="absolute top-0 right-0 w-16 h-16 bg-green-500/5 rounded-full -translate-y-1/2 translate-x-1/2 pointer-events-none" />
      )}

      <div className="px-3.5 pt-3 pb-2.5 space-y-2.5">
        {/* Row 1: Title + Priority text */}
        <div className="flex items-start gap-2">
          <p className="text-sm font-semibold flex-1 leading-snug text-foreground group-hover:text-foreground/90">
            {task.title}
          </p>
          <span className={`shrink-0 text-[10px] font-bold uppercase tracking-wide ${pc.textColor}`}>
            {pc.label}
          </span>
        </div>

        {/* Row 2: Project › Board breadcrumb */}
        <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Link
            href={`/projects/${task.projectId}`}
            className="inline-flex items-center gap-1 hover:text-foreground/80 transition-colors shrink-0 min-w-0"
            onClick={(e) => e.stopPropagation()}
          >
            <FolderOpen className="h-3 w-3 shrink-0 opacity-60" />
            <span className="truncate max-w-[110px]">{task.project.name}</span>
          </Link>
          {task.subproject && (
            <>
              <span className="opacity-30">›</span>
              <Link
                href={`/projects/${task.projectId}/${task.subproject.id}`}
                className="inline-flex items-center gap-1 hover:text-foreground/80 transition-colors shrink-0 min-w-0"
                onClick={(e) => e.stopPropagation()}
              >
                <LayoutDashboard className="h-3 w-3 shrink-0 opacity-60" />
                <span className="truncate max-w-[90px]">{task.subproject.name}</span>
              </Link>
            </>
          )}
        </div>

        {/* Row 3: Date + subtask count | Assignees */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            {dueDateObj && (
              <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 ${
                isOverdue
                  ? "bg-red-500/10 text-red-500"
                  : "bg-muted/60"
              }`}>
                {isOverdue
                  ? <AlertTriangle className="h-3 w-3" />
                  : <Calendar className="h-3 w-3 opacity-60" />}
                {format(dueDateObj, "MMM d")}
              </span>
            )}

            {totalSubtasks > 0 && (
              <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 ${
                allMySubtasksDone ? "bg-green-500/10 text-green-500" : "bg-muted/60"
              }`}>
                <CheckSquare className="h-3 w-3" />
                {completedSubtasks}/{totalSubtasks}
              </span>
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
                  className="h-6 w-6 ring-2 ring-card text-[9px]"
                />
              ))}
              {task.assignees.length > 3 && (
                <div className="h-6 w-6 rounded-full bg-muted ring-2 ring-card flex items-center justify-center">
                  <span className="text-[9px] font-medium text-muted-foreground">
                    +{task.assignees.length - 3}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
