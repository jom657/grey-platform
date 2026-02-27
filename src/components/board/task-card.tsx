"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { TaskWithDetails } from "@/types";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useBoardStore } from "@/stores/board-store";
import { Building2, Calendar, CheckSquare, MessageSquare, Paperclip } from "lucide-react";
import { format } from "date-fns";
import { getDepartmentColor } from "@/lib/department-colors";

interface TaskCardProps {
  task: TaskWithDetails;
}

const priorityColors = {
  LOW: "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300",
  MEDIUM: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300",
  HIGH: "bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300",
  URGENT: "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300",
};

const priorityBorderColors = {
  LOW: "border-l-green-500",
  MEDIUM: "border-l-yellow-500",
  HIGH: "border-l-orange-500",
  URGENT: "border-l-red-500",
};

export function TaskCard({ task }: TaskCardProps) {
  const openTaskModal = useBoardStore((state) => state.openTaskModal);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    data: {
      type: "task",
      task,
    },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const completedSubtasks = task.subtasks?.filter((s) => s.completed).length || 0;
  const totalSubtasks = task.subtasks?.length || 0;
  const commentCount = task.comments?.length || 0;
  const attachmentCount = task._count?.attachments || 0;

  return (
    <Card
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`task-card border-l-4 overflow-hidden w-full ${priorityBorderColors[task.priority]} hover:scale-[1.02] ${isDragging ? "dragging" : ""}`}
      onClick={() => openTaskModal(task.id)}
    >
      <div className="space-y-2 min-w-0 overflow-hidden">
        <div className="flex items-start justify-between gap-2">
          <h4 className="font-medium leading-tight min-w-0 truncate" title={task.title}>{task.title}</h4>
          <Badge
            variant="secondary"
            className={`shrink-0 text-xs ${priorityColors[task.priority]}`}
          >
            {task.priority.toLowerCase()}
          </Badge>
        </div>

        {task.description && (
          <p className="text-sm text-muted-foreground truncate" title={task.description}>
            {task.description}
          </p>
        )}

        {task.departments && task.departments.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {task.departments.map((dept) => {
              const color = getDepartmentColor(dept.id);
              return (
                <span
                  key={dept.id}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${color.bg} ${color.text}`}
                >
                  <Building2 className="h-2.5 w-2.5" />
                  {dept.name}
                </span>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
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
            {attachmentCount > 0 && (
              <span className="flex items-center gap-1">
                <Paperclip className="h-3 w-3" />
                {attachmentCount}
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
