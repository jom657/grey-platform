"use client";

import { useEffect, useState, useTransition } from "react";
import { useBoardStore } from "@/stores/board-store";
import { getTask, updateTask, deleteTask, canDeleteTasks } from "@/actions/tasks";
import { TaskWithDetails, Priority } from "@/types";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SubtaskList } from "./subtask-list";
import { CommentSection } from "./comment-section";
import { ReminderPicker } from "./reminder-picker";
import { AttachmentList } from "./attachment-list";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Calendar, Loader2, Trash2, User, Flag } from "lucide-react";
import { format } from "date-fns";

interface TaskModalProps {
  projectMembers: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  }[];
  projectId: string;
}

export function TaskModal({ projectMembers, projectId }: TaskModalProps) {
  const { selectedTaskId, isTaskModalOpen, closeTaskModal } = useBoardStore();
  const [task, setTask] = useState<TaskWithDetails | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [canDelete, setCanDelete] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("MEDIUM");
  const [dueDate, setDueDate] = useState("");
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);

  useEffect(() => {
    if (selectedTaskId && isTaskModalOpen) {
      setIsLoading(true);

      // Check delete permission
      canDeleteTasks().then(setCanDelete);

      getTask(selectedTaskId).then((fetchedTask) => {
        if (fetchedTask) {
          setTask(fetchedTask as TaskWithDetails);
          setTitle(fetchedTask.title);
          setDescription(fetchedTask.description || "");
          setPriority(fetchedTask.priority);
          setDueDate(
            fetchedTask.dueDate
              ? format(new Date(fetchedTask.dueDate), "yyyy-MM-dd")
              : ""
          );
          setAssigneeIds(fetchedTask.assignees?.map((a: { id: string }) => a.id) ?? []);
        }
        setIsLoading(false);
      });
    }
  }, [selectedTaskId, isTaskModalOpen]);

  const handleClose = () => {
    closeTaskModal();
    setTask(null);
  };

  const handleSave = () => {
    if (!task) return;

    startTransition(async () => {
      await updateTask(task.id, {
        title: title.trim(),
        description: description.trim() || null,
        priority,
        dueDate: dueDate ? new Date(dueDate) : null,
        assigneeIds,
      });
    });
  };

  const handleDelete = () => {
    if (!task) return;

    if (confirm("Are you sure you want to delete this task?")) {
      startTransition(async () => {
        await deleteTask(task.id);
        handleClose();
      });
    }
  };

  const priorityOptions: { value: Priority; label: string; color: string }[] = [
    { value: "LOW", label: "Low", color: "text-green-600" },
    { value: "MEDIUM", label: "Medium", color: "text-yellow-600" },
    { value: "HIGH", label: "High", color: "text-orange-600" },
    { value: "URGENT", label: "Urgent", color: "text-red-600" },
  ];

  return (
    <Dialog open={isTaskModalOpen} onOpenChange={handleClose}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-hidden p-0">
        <DialogTitle className="sr-only">
          {task ? `Edit Task: ${task.title}` : "Task Details"}
        </DialogTitle>
        {isLoading ? (
          <div className="flex h-96 items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : task ? (
          <ScrollArea className="max-h-[90vh]">
            <div className="p-6">
              <div className="space-y-6">
                <div className="space-y-2">
                  <Input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    onBlur={handleSave}
                    className="text-lg font-semibold border-none px-0 focus-visible:ring-0"
                    placeholder="Task title..."
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label className="flex items-center gap-2">
                      <Flag className="h-4 w-4" />
                      Priority
                    </Label>
                    <Select
                      value={priority}
                      onValueChange={(value: Priority) => {
                        setPriority(value);
                        startTransition(async () => {
                          await updateTask(task.id, { priority: value });
                        });
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {priorityOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            <span className={option.color}>{option.label}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label className="flex items-center gap-2">
                      <Calendar className="h-4 w-4" />
                      Due Date
                    </Label>
                    <Input
                      type="date"
                      value={dueDate}
                      onChange={(e) => {
                        setDueDate(e.target.value);
                        startTransition(async () => {
                          await updateTask(task.id, {
                            dueDate: e.target.value
                              ? new Date(e.target.value)
                              : null,
                          });
                        });
                      }}
                    />
                  </div>

                  <div className="space-y-2 sm:col-span-2">
                    <Label className="flex items-center gap-2">
                      <User className="h-4 w-4" />
                      Assignees
                    </Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          className="w-full justify-start h-auto min-h-9 py-1.5 font-normal"
                        >
                          {assigneeIds.length === 0 ? (
                            <span className="text-muted-foreground">Select assignees...</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {assigneeIds.map((id) => {
                                const member = projectMembers.find((m) => m.id === id);
                                return member ? (
                                  <span
                                    key={id}
                                    className="flex items-center gap-1 bg-secondary rounded-full px-2 py-0.5 text-xs"
                                  >
                                    <UserAvatar
                                      name={member.name}
                                      image={member.image}
                                      className="h-4 w-4"
                                    />
                                    {member.name || member.email}
                                  </span>
                                ) : null;
                              })}
                            </div>
                          )}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-64 p-2" align="start">
                        <div className="space-y-1">
                          {projectMembers.map((member) => {
                            const isSelected = assigneeIds.includes(member.id);
                            return (
                              <label
                                key={member.id}
                                className="flex items-center gap-2 rounded-md p-1.5 hover:bg-accent cursor-pointer"
                              >
                                <Checkbox
                                  checked={isSelected}
                                  onCheckedChange={() => {
                                    const newIds = isSelected
                                      ? assigneeIds.filter((id) => id !== member.id)
                                      : [...assigneeIds, member.id];
                                    setAssigneeIds(newIds);
                                    startTransition(async () => {
                                      await updateTask(task.id, { assigneeIds: newIds });
                                    });
                                  }}
                                />
                                <UserAvatar
                                  name={member.name}
                                  image={member.image}
                                  className="h-5 w-5"
                                />
                                <span className="truncate text-sm">
                                  {member.name || member.email}
                                </span>
                              </label>
                            );
                          })}
                          {projectMembers.length === 0 && (
                            <p className="text-xs text-muted-foreground text-center py-2">
                              No members in this project
                            </p>
                          )}
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>

                  <div className="space-y-2 sm:col-span-2">
                    <ReminderPicker
                      taskId={task.id}
                      dueDate={dueDate ? new Date(dueDate) : null}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Description</Label>
                  <Textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    onBlur={handleSave}
                    placeholder="Add a description..."
                    rows={4}
                  />
                </div>

                <Separator />

                <SubtaskList subtasks={task.subtasks} taskId={task.id} projectMembers={projectMembers} />

                <Separator />

                <CommentSection comments={task.comments} taskId={task.id} projectMembers={projectMembers} />

                <Separator />

                <AttachmentList taskId={task.id} />

                <Separator />

                <div className="flex justify-between items-center">
                  {canDelete ? (
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={handleDelete}
                      disabled={isPending}
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      Delete Task
                    </Button>
                  ) : (
                    <div />
                  )}
                  <p className="text-xs text-muted-foreground">
                    Created by {task.creator.name || task.creator.email}
                  </p>
                </div>
              </div>
            </div>
          </ScrollArea>
        ) : (
          <div className="flex h-96 items-center justify-center">
            <p className="text-muted-foreground">Task not found</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
