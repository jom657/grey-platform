"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useBoardStore } from "@/stores/board-store";
import { Calendar, CheckSquare, FolderOpen, MessageSquare } from "lucide-react";
import { format } from "date-fns";
import Link from "next/link";
import { Priority } from "@prisma/client";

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
  project: { id: string; name: string };
  column: { id: string; name: string; color: string };
  assignees: { id: string; name: string | null; email: string; image: string | null }[];
  creator: { id: string; name: string | null; email: string; image: string | null };
  subtasks: { id: string; completed: boolean }[];
  comments: { id: string }[];
}

interface MyTaskCardProps {
  task: MyTaskWithProject;
}

const priorityColors: Record<Priority, string> = {
  LOW: "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300",
  MEDIUM: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300",
  HIGH: "bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300",
  URGENT: "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300",
};

const priorityBorderColors: Record<Priority, string> = {
  LOW: "border-l-green-500",
  MEDIUM: "border-l-yellow-500",
  HIGH: "border-l-orange-500",
  URGENT: "border-l-red-500",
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
  const commentCount = task.comments?.length || 0;

  return (
    <Card
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`task-card border-l-4 ${priorityBorderColors[task.priority]} hover:scale-[1.02] ${isDragging ? "dragging" : ""}`}
      onClick={() => openTaskModal(task.id)}
    >
      <div className="space-y-2">
        {/* Project badge */}
        <Link
          href={`/projects/${task.projectId}`}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
          onClick={(e) => e.stopPropagation()}
        >
          <FolderOpen className="h-3 w-3" />
          <span className="truncate max-w-[160px]">{task.project.name}</span>
        </Link>

        <div className="flex items-start justify-between gap-2">
          <h4 className="font-medium leading-tight">{task.title}</h4>
          <Badge
            variant="secondary"
            className={`shrink-0 text-xs ${priorityColors[task.priority]}`}
          >
            {task.priority.toLowerCase()}
          </Badge>
        </div>

        {task.description && (
          <p className="text-sm text-muted-foreground line-clamp-2">
            {task.description}
          </p>
        )}

        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            {task.dueDate && (
              <span className="flex items-center gap-1">
                <Calendar className="h-3 w-3" />
                {format(new Date(task.dueDate), "MMM d")}
              </span>
            )}
            {totalSubtasks > 0 && (
              <span className="flex items-center gap-1">
                <CheckSquare className="h-3 w-3" />
                {completedSubtasks}/{totalSubtasks}
              </span>
            )}
            {commentCount > 0 && (
              <span className="flex items-center gap-1">
                <MessageSquare className="h-3 w-3" />
                {commentCount}
              </span>
            )}
          </div>

          {task.assignees && task.assignees.length > 0 && (
            <div className="flex -space-x-1.5">
              {task.assignees.slice(0, 3).map((assignee) => (
                <UserAvatar
                  key={assignee.id}
                  name={assignee.name}
                  image={assignee.image}
                  className="h-6 w-6 ring-2 ring-background"
                />
              ))}
              {task.assignees.length > 3 && (
                <div className="h-6 w-6 rounded-full bg-muted ring-2 ring-background flex items-center justify-center">
                  <span className="text-[10px] font-medium text-muted-foreground">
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
