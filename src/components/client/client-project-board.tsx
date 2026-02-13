"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { UserAvatar } from "@/components/shared/user-avatar";
import {
  Calendar,
  MessageSquare,
  Paperclip,
  CheckSquare,
  AlertTriangle,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ClientTaskModal } from "./client-task-modal";

interface Task {
  id: string;
  title: string;
  description: string | null;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  dueDate: Date | null;
  position: number;
  assignees: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  }[];
  subtasks: {
    id: string;
    title: string;
    completed: boolean;
    position: number;
  }[];
  _count: {
    comments: number;
    attachments: number;
  };
}

interface Column {
  id: string;
  name: string;
  color: string;
  position: number;
  tasks: Task[];
}

interface Project {
  id: string;
  name: string;
  description: string | null;
  members: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  }[];
  columns: Column[];
}

interface ClientProjectBoardProps {
  project: Project;
}

const priorityColors = {
  LOW: "bg-slate-500/10 text-slate-600 dark:text-slate-400",
  MEDIUM: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  HIGH: "bg-orange-500/10 text-orange-600 dark:text-orange-400",
  URGENT: "bg-red-500/10 text-red-600 dark:text-red-400",
};

const priorityDots = {
  LOW: "bg-slate-500",
  MEDIUM: "bg-blue-500",
  HIGH: "bg-orange-500",
  URGENT: "bg-red-500",
};

export function ClientProjectBoard({ project }: ClientProjectBoardProps) {
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const isOverdue = (dueDate: Date | null) => {
    if (!dueDate) return false;
    return new Date(dueDate) < new Date();
  };

  return (
    <>
      <div className="flex gap-4 p-6 overflow-x-auto h-full">
        {project.columns.map((column) => (
          <div
            key={column.id}
            className="flex-shrink-0 w-80 flex flex-col bg-muted/50 rounded-lg"
          >
            {/* Column Header */}
            <div className="p-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div
                  className="w-3 h-3 rounded-full"
                  style={{ backgroundColor: column.color }}
                />
                <h3 className="font-medium">{column.name}</h3>
                <Badge variant="secondary" className="ml-1">
                  {column.tasks.length}
                </Badge>
              </div>
            </div>

            {/* Tasks */}
            <div className="flex-1 overflow-y-auto p-2 space-y-2">
              {column.tasks.map((task) => {
                const completedSubtasks = task.subtasks.filter(
                  (s) => s.completed
                ).length;
                const totalSubtasks = task.subtasks.length;
                const taskIsOverdue = isOverdue(task.dueDate);

                return (
                  <Card
                    key={task.id}
                    className="cursor-pointer hover:shadow-md transition-shadow"
                    onClick={() => setSelectedTaskId(task.id)}
                  >
                    <CardContent className="p-3 space-y-2">
                      {/* Priority & Title */}
                      <div className="flex items-start gap-2">
                        <div
                          className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                            priorityDots[task.priority]
                          }`}
                        />
                        <p className="font-medium text-sm line-clamp-2">
                          {task.title}
                        </p>
                      </div>

                      {/* Description preview */}
                      {task.description && (
                        <p className="text-xs text-muted-foreground line-clamp-2 pl-4">
                          {task.description}
                        </p>
                      )}

                      {/* Meta info */}
                      <div className="flex items-center gap-3 text-xs text-muted-foreground pl-4">
                        {/* Due date */}
                        {task.dueDate && (
                          <div
                            className={`flex items-center gap-1 ${
                              taskIsOverdue ? "text-red-500" : ""
                            }`}
                          >
                            {taskIsOverdue ? (
                              <AlertTriangle className="h-3 w-3" />
                            ) : (
                              <Calendar className="h-3 w-3" />
                            )}
                            <span>
                              {formatDistanceToNow(new Date(task.dueDate), {
                                addSuffix: true,
                              })}
                            </span>
                          </div>
                        )}

                        {/* Subtasks */}
                        {totalSubtasks > 0 && (
                          <div className="flex items-center gap-1">
                            <CheckSquare className="h-3 w-3" />
                            <span>
                              {completedSubtasks}/{totalSubtasks}
                            </span>
                          </div>
                        )}

                        {/* Comments */}
                        {task._count.comments > 0 && (
                          <div className="flex items-center gap-1">
                            <MessageSquare className="h-3 w-3" />
                            <span>{task._count.comments}</span>
                          </div>
                        )}

                        {/* Attachments */}
                        {task._count.attachments > 0 && (
                          <div className="flex items-center gap-1">
                            <Paperclip className="h-3 w-3" />
                            <span>{task._count.attachments}</span>
                          </div>
                        )}
                      </div>

                      {/* Footer: Assignee & Priority */}
                      <div className="flex items-center justify-between pt-2 border-t">
                        {task.assignees && task.assignees.length > 0 ? (
                          <div className="flex items-center gap-2">
                            <div className="flex -space-x-1.5">
                              {task.assignees.slice(0, 3).map((assignee) => (
                                <UserAvatar
                                  key={assignee.id}
                                  name={assignee.name}
                                  image={assignee.image}
                                  className="h-5 w-5 ring-2 ring-background"
                                />
                              ))}
                              {task.assignees.length > 3 && (
                                <div className="h-5 w-5 rounded-full bg-muted ring-2 ring-background flex items-center justify-center">
                                  <span className="text-[9px] font-medium text-muted-foreground">+{task.assignees.length - 3}</span>
                                </div>
                              )}
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {task.assignees.length === 1
                                ? task.assignees[0].name
                                : `${task.assignees.length} assigned`}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            Unassigned
                          </span>
                        )}
                        <Badge
                          variant="secondary"
                          className={`text-xs ${priorityColors[task.priority]}`}
                        >
                          {task.priority}
                        </Badge>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}

              {column.tasks.length === 0 && (
                <div className="text-center py-8 text-muted-foreground text-sm">
                  No tasks in this column
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Task Modal */}
      <ClientTaskModal
        taskId={selectedTaskId}
        projectId={project.id}
        projectMembers={project.members}
        open={!!selectedTaskId}
        onClose={() => setSelectedTaskId(null)}
      />
    </>
  );
}
