"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useBoardStore } from "@/stores/board-store";
import { getTask, getMentionableUsers, updateTask, deleteTask, canDeleteTasks, addTaskLink, updateTaskLink, removeTaskLink, setTaskDefaultEmailTemplate } from "@/actions/tasks";
import { EmailTemplateSelect } from "@/components/task/email-template-select";
import { MoveTaskToProjectDialog } from "@/components/task/move-task-to-project-dialog";
import { TaskWithDetails, TaskLinkType, Priority } from "@/types";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SubtaskList } from "./subtask-list";
import { CommentSection } from "./comment-section";
import { ReminderPicker } from "./reminder-picker";
import { AttachmentList } from "./attachment-list";
import { EmailReplyPanel } from "./EmailReplyPanel";
import { UserAvatar } from "@/components/shared/user-avatar";
import { SendTaskEmailModal } from "@/components/task/send-task-email-modal/SendTaskEmailModal";
import { toast } from "sonner";
import {
  Building2,
  Calendar,
  Loader2,
  Mail,
  Move,
  Trash2,
  User,
  Flag,
  MessageSquare,
  Paperclip,
  FileText,
  Clock,
  Link2,
  ExternalLink,
  Plus,
  Check,
  X,
  FolderOpen,
  ChevronRight,
  LayoutDashboard,
  Search,
} from "lucide-react";
import { format } from "date-fns";
import React from "react";

interface TaskModalProps {
  projectMembers: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  }[];
  projectDepartments?: {
    id: string;
    name: string;
  }[];
  projectId: string;
  /** When set, only subtasks assigned to this user ID are shown in the modal */
  filterSubtasksToUserId?: string;
  /** When true, viewer cannot edit anything (CLIENT role). Comments still allowed. */
  readOnly?: boolean;
  /** The current viewer's role — used to gate the admin-only "Default email template" field. */
  currentUserRole?: string | null;
}

const priorityConfig: Record<Priority, { label: string; color: string; bg: string }> = {
  LOW: { label: "Low", color: "text-green-600", bg: "bg-green-100 dark:bg-green-900/30" },
  MEDIUM: { label: "Medium", color: "text-yellow-600", bg: "bg-yellow-100 dark:bg-yellow-900/30" },
  HIGH: { label: "High", color: "text-orange-600", bg: "bg-orange-100 dark:bg-orange-900/30" },
  URGENT: { label: "Urgent", color: "text-red-600", bg: "bg-red-100 dark:bg-red-900/30" },
};

export function TaskModal({ projectMembers, projectDepartments = [], projectId, filterSubtasksToUserId, readOnly = false, currentUserRole }: TaskModalProps) {
  const { selectedTaskId, isTaskModalOpen, closeTaskModal } = useBoardStore();
  const [task, setTask] = useState<TaskWithDetails | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [canDelete, setCanDelete] = useState(false);
  const [isMoveDialogOpen, setIsMoveDialogOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("MEDIUM");
  const [dueDate, setDueDate] = useState("");
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [taskDepartmentIds, setTaskDepartmentIds] = useState<string[]>([]);
  const [commentCount, setCommentCount] = useState(0);
  const [attachmentCount, setAttachmentCount] = useState(0);
  const [taskLinks, setTaskLinks] = useState<TaskLinkType[]>([]);
  const [assigneeSearch, setAssigneeSearch] = useState("");
  const [deptSearch, setDeptSearch] = useState("");
  // Team-wide mentionable/assignable users for the open task, loaded on open.
  const [mentionUsers, setMentionUsers] = useState<TaskModalProps["projectMembers"]>([]);

  // Email modal state
  const [emailModalOpen, setEmailModalOpen] = useState(false);

  // Admin-only gate for the "Default email template" field
  const isAdminOrManager = currentUserRole === "ADMIN" || currentUserRole === "MANAGER";
  // Client email tasks get a team-only Reply tab (drafts never reach clients).
  const showReplyTab =
    !readOnly && currentUserRole !== "CLIENT" && !!task?.sourceThreadId && task?.sourceKind === "email";

  // Mentionable / assignable people. We load a team-wide list on open (every
  // active team member is taggable on any task, plus the project's own
  // clients) so collaboration isn't limited to project membership. Falls back
  // to the prop, then the open task's own project members, before that loads.
  const effectiveMembers = useMemo(() => {
    if (mentionUsers.length > 0) return mentionUsers;
    if (projectMembers.length > 0) return projectMembers;
    const project = task?.project;
    if (!project) return projectMembers;
    const seen = new Set<string>();
    const list: TaskModalProps["projectMembers"] = [];
    for (const u of [
      project.owner,
      ...(project.members ?? []),
      ...(project.clientUsers ?? []),
    ]) {
      if (u && !seen.has(u.id)) {
        seen.add(u.id);
        list.push(u);
      }
    }
    return list;
  }, [mentionUsers, projectMembers, task]);

  useEffect(() => {
    if (selectedTaskId && isTaskModalOpen) {
      setIsLoading(true);

      canDeleteTasks(selectedTaskId).then(setCanDelete);

      getTask(selectedTaskId).then((fetchedTask) => {
        if (fetchedTask) {
          // When opened from My Tasks, filter subtasks to only the current user's
          if (filterSubtasksToUserId && fetchedTask.subtasks) {
            fetchedTask = {
              ...fetchedTask,
              subtasks: fetchedTask.subtasks.filter(
                (s: { assigneeId: string | null }) => s.assigneeId === filterSubtasksToUserId
              ),
            };
          }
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
          setTaskDepartmentIds(fetchedTask.departments?.map((d: { id: string }) => d.id) ?? []);
          setCommentCount(fetchedTask.comments?.length ?? 0);
          setTaskLinks((fetchedTask.links as TaskLinkType[]) ?? []);

          // Team-wide mention/assign list scoped to this task's project.
          getMentionableUsers(fetchedTask.projectId).then(setMentionUsers);
        }
        setIsLoading(false);
      });
    }
  }, [selectedTaskId, isTaskModalOpen]);

  const handleClose = () => {
    closeTaskModal();
    setTask(null);
    setMentionUsers([]);
  };

  const handleSave = () => {
    if (!task || readOnly) return;

    startTransition(async () => {
      await updateTask(task.id, {
        title: title.trim(),
        description: description.trim() || null,
        priority,
        dueDate: dueDate ? new Date(dueDate) : null,
        assigneeIds,
        departmentIds: taskDepartmentIds,
      });
    });
  };

  const handleDelete = () => {
    if (!task || readOnly) return;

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

  const currentPriority = priorityConfig[priority];

  // Derive client linkage from task data
  const client = task?.project?.clientLinks?.[0]?.client ?? null;
  const canSendEmail = !readOnly && !!client?.contactEmail;
  const buttonLabel = task?.defaultEmailTemplateId ? "Send completion email" : "Email client";
  const buttonDisabledReason = !client
    ? "Link a client in project settings"
    : !client.contactEmail
    ? "Set a contact email for this client"
    : null;

  return (
    <Dialog open={isTaskModalOpen} onOpenChange={handleClose}>
      <DialogContent
        className="
          scroll-modern isolate p-0 gap-0
          max-h-[90vh] w-[96vw] max-w-[calc(100%-2rem)] sm:max-w-[1100px]
          overflow-x-hidden overflow-y-auto lg:overflow-hidden
          rounded-2xl border-0
          ring-1 ring-border/70 dark:ring-foreground/[0.08]
          bg-card!
          dark:bg-gradient-to-b dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015]
          shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_24px_60px_-20px_oklch(0_0_0_/_0.20)]
          dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_24px_60px_-20px_oklch(0_0_0_/_0.6)]
        "
        showCloseButton={false}
      >
        {/* Top luminous accent line */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent z-10"
        />
        {/* Atmospheric corner glow — top-right */}
        <span
          aria-hidden
          className="pointer-events-none absolute -top-24 -right-24 h-56 w-56 rounded-full bg-primary/[0.06] dark:bg-primary/[0.10] blur-3xl"
        />
        {/* Atmospheric corner glow — bottom-left, cyan for depth */}
        <span
          aria-hidden
          className="pointer-events-none absolute -bottom-24 -left-24 h-56 w-56 rounded-full bg-cyan-500/[0.04] dark:bg-cyan-500/[0.07] blur-3xl"
        />
        <DialogTitle className="sr-only">
          {task ? `Edit Task: ${task.title}` : "Task Details"}
        </DialogTitle>
        {isLoading ? (
          <div className="flex h-[500px] items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : task ? (
          <div className="flex flex-col w-full lg:flex-row lg:h-[85vh] lg:max-h-[820px] lg:overflow-hidden">
            {/* Left Panel - Task Details */}
            <div className="scroll-modern flex-1 min-w-0 overflow-x-hidden lg:overflow-y-auto lg:border-r border-b lg:border-b-0">
              <div className="p-5 space-y-5">
                {/* Header: Title + Priority Badge */}
                <div className="space-y-2">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <Input
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        onBlur={handleSave}
                        readOnly={readOnly}
                        className="text-lg font-semibold h-auto px-2 py-1 rounded-md border-transparent bg-transparent hover:bg-muted/50 focus:bg-background focus:border-input focus-visible:ring-1 read-only:hover:bg-transparent read-only:cursor-default"
                        placeholder="Task title..."
                      />
                    </div>
                    <Badge
                      variant="secondary"
                      className={`${currentPriority.bg} ${currentPriority.color} shrink-0 font-medium mt-1.5`}
                    >
                      {currentPriority.label}
                    </Badge>
                    {!readOnly && (
                      <Button
                        variant="outline"
                        size="icon"
                        disabled={!canSendEmail}
                        onClick={() => setEmailModalOpen(true)}
                        title={buttonDisabledReason ?? buttonLabel}
                        aria-label={buttonLabel}
                        className="shrink-0 mt-1.5 h-7 w-7 rounded-full"
                      >
                        <Mail className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {readOnly && (
                      <Badge
                        variant="outline"
                        className="shrink-0 font-medium mt-1.5 text-[10.5px] uppercase tracking-wide"
                      >
                        View only
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground flex items-center gap-1.5 pl-2">
                    <Clock className="h-3 w-3" />
                    Created by {task.creator.name || task.creator.email}
                  </p>
                  {(task.project || task.subproject) && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1 pl-2">
                      <FolderOpen className="h-3 w-3 shrink-0" />
                      {task.project && (
                        <Link
                          href={`/projects/${task.project.id}`}
                          className="font-medium text-foreground/80 hover:text-foreground hover:underline transition-colors"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {task.project.name}
                        </Link>
                      )}
                      {task.subproject && (
                        <>
                          <ChevronRight className="h-3 w-3 shrink-0" />
                          <LayoutDashboard className="h-3 w-3 shrink-0" />
                          <Link
                            href={`/projects/${task.projectId}/${task.subproject.id}`}
                            className="hover:text-foreground hover:underline transition-colors"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {task.subproject.name}
                          </Link>
                        </>
                      )}
                    </p>
                  )}
                </div>

                {/* Properties Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 rounded-lg border bg-muted/30 p-4">
                  {/* Priority */}
                  <div className="space-y-1.5">
                    <Label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Flag className="h-3.5 w-3.5" />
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
                      <SelectTrigger className="h-8 text-sm">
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

                  {/* Due Date */}
                  <div className="space-y-1.5">
                    <Label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Calendar className="h-3.5 w-3.5" />
                      Due Date
                    </Label>
                    <Input
                      type="date"
                      value={dueDate}
                      className="h-8 text-sm"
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

                  {/* Assignees - full width */}
                  <div className="sm:col-span-2 space-y-1.5">
                    <Label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <User className="h-3.5 w-3.5" />
                      Assignees
                    </Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          className="w-full justify-start h-auto min-h-8 py-1 font-normal text-sm"
                        >
                          {assigneeIds.length === 0 ? (
                            <span className="text-muted-foreground">Select assignees...</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {assigneeIds.map((id) => {
                                const member =
                                  effectiveMembers.find((m) => m.id === id) ??
                                  task.assignees?.find((a: { id: string }) => a.id === id);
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
                        <div className="relative mb-2">
                          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                          <Input
                            placeholder="Search members..."
                            value={assigneeSearch}
                            onChange={(e) => setAssigneeSearch(e.target.value)}
                            className="h-8 pl-7 text-sm"
                          />
                        </div>
                        <div className="scroll-modern space-y-1 max-h-48 overflow-y-auto">
                          {effectiveMembers
                            .filter((m) => {
                              const q = assigneeSearch.toLowerCase();
                              return (m.name ?? "").toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
                            })
                            .map((member) => {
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
                          {effectiveMembers.filter((m) => {
                            const q = assigneeSearch.toLowerCase();
                            return (m.name ?? "").toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
                          }).length === 0 && (
                            <p className="text-xs text-muted-foreground text-center py-2">
                              {assigneeSearch ? "No members found" : "No members in this project"}
                            </p>
                          )}
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>

                  {/* Departments - full width */}
                  {projectDepartments.length > 0 && (
                    <div className="sm:col-span-2 space-y-1.5">
                      <Label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Building2 className="h-3.5 w-3.5" />
                        Departments
                      </Label>
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            variant="outline"
                            className="w-full justify-start h-auto min-h-8 py-1 font-normal text-sm"
                          >
                            {taskDepartmentIds.length === 0 ? (
                              <span className="text-muted-foreground">Select departments...</span>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {taskDepartmentIds.map((id) => {
                                  const dept = projectDepartments.find((d) => d.id === id);
                                  return dept ? (
                                    <span
                                      key={id}
                                      className="flex items-center gap-1 bg-blue-100 dark:bg-blue-900/40 rounded-full px-2 py-0.5 text-xs text-blue-700 dark:text-blue-300"
                                    >
                                      <Building2 className="h-3 w-3" />
                                      {dept.name}
                                    </span>
                                  ) : null;
                                })}
                              </div>
                            )}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-64 p-2" align="start">
                          <div className="relative mb-2">
                            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                            <Input
                              placeholder="Search departments..."
                              value={deptSearch}
                              onChange={(e) => setDeptSearch(e.target.value)}
                              className="h-8 pl-7 text-sm"
                            />
                          </div>
                          <div className="scroll-modern space-y-1 max-h-48 overflow-y-auto">
                            {projectDepartments
                              .filter((d) => d.name.toLowerCase().includes(deptSearch.toLowerCase()))
                              .map((dept) => {
                                const isSelected = taskDepartmentIds.includes(dept.id);
                                return (
                                  <label
                                    key={dept.id}
                                    className="flex items-center gap-2 rounded-md p-1.5 hover:bg-accent cursor-pointer"
                                  >
                                    <Checkbox
                                      checked={isSelected}
                                      onCheckedChange={() => {
                                        const newIds = isSelected
                                          ? taskDepartmentIds.filter((id) => id !== dept.id)
                                          : [...taskDepartmentIds, dept.id];
                                        setTaskDepartmentIds(newIds);
                                        startTransition(async () => {
                                          await updateTask(task.id, { departmentIds: newIds });
                                        });
                                      }}
                                    />
                                    <Building2 className="h-4 w-4 text-muted-foreground" />
                                    <span className="truncate text-sm">{dept.name}</span>
                                  </label>
                                );
                              })}
                            {projectDepartments.filter((d) => d.name.toLowerCase().includes(deptSearch.toLowerCase())).length === 0 && (
                              <p className="text-xs text-muted-foreground text-center py-2">No departments found</p>
                            )}
                          </div>
                        </PopoverContent>
                      </Popover>
                    </div>
                  )}

                  {/* Reminder - full width */}
                  <div className="col-span-2">
                    <ReminderPicker
                      taskId={task.id}
                      dueDate={dueDate ? new Date(dueDate) : null}
                    />
                  </div>

                  {/* Default email template — admin/manager only */}
                  {isAdminOrManager && (
                    <div className="sm:col-span-2">
                      <EmailTemplateSelect
                        value={task.defaultEmailTemplateId ?? null}
                        onChange={async (next) => {
                          try {
                            await setTaskDefaultEmailTemplate(task.id, next);
                            // Refresh local task state so button label updates
                            const refreshed = await getTask(task.id);
                            if (refreshed) setTask(refreshed as TaskWithDetails);
                            toast.success(next ? "Default template set" : "Default template cleared");
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : "Update failed");
                          }
                        }}
                      />
                    </div>
                  )}
                </div>

                {/* Description */}
                <div className="space-y-2">
                  <Label className="flex items-center gap-1.5 text-sm font-medium">
                    <FileText className="h-4 w-4" />
                    Description
                  </Label>
                  <Textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    onBlur={handleSave}
                    readOnly={readOnly}
                    placeholder="Add a detailed description..."
                    rows={3}
                    className="resize-none text-sm max-w-full [field-sizing:normal] read-only:cursor-default"
                  />
                </div>

                {/* Task Links */}
                <TaskLinksSection
                  taskId={task.id}
                  links={taskLinks}
                  onLinksChange={setTaskLinks}
                  isPending={isPending}
                  startTransition={startTransition}
                />

                {/* Subtasks */}
                <div>
                  <SubtaskList subtasks={task.subtasks} taskId={task.id} projectMembers={effectiveMembers} />
                </div>

                {/* Admin actions: move to project + delete */}
                {(canDelete || isAdminOrManager) && !readOnly && (
                  <div className="pt-3 border-t flex flex-wrap gap-2">
                    {isAdminOrManager && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setIsMoveDialogOpen(true)}
                        disabled={isPending}
                      >
                        <Move className="mr-2 h-4 w-4" />
                        Move to project
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={handleDelete}
                        disabled={isPending}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        Delete Task
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right Panel - Activity (Comments & Attachments) */}
            <div className="flex w-full lg:w-[360px] shrink-0 flex-col bg-muted/10">
              <Tabs defaultValue="comments" className="flex flex-1 flex-col lg:overflow-hidden">
                <div className="border-b px-4 pt-4 pb-0">
                  <TabsList className="w-full">
                    <TabsTrigger value="comments" className="flex-1 gap-1.5">
                      <MessageSquare className="h-4 w-4" />
                      Comments
                      {commentCount > 0 && (
                        <Badge variant="secondary" className="ml-1 h-5 min-w-5 px-1 text-[10px]">
                          {commentCount}
                        </Badge>
                      )}
                    </TabsTrigger>
                    <TabsTrigger value="attachments" className="flex-1 gap-1.5">
                      <Paperclip className="h-4 w-4" />
                      Files
                      {attachmentCount > 0 && (
                        <Badge variant="secondary" className="ml-1 h-5 min-w-5 px-1 text-[10px]">
                          {attachmentCount}
                        </Badge>
                      )}
                    </TabsTrigger>
                    {showReplyTab && (
                      <TabsTrigger value="reply" className="flex-1 gap-1.5">
                        <Mail className="h-4 w-4" />
                        Reply
                      </TabsTrigger>
                    )}
                  </TabsList>
                </div>

                <TabsContent value="comments" className="lg:flex-1 lg:overflow-hidden mt-0">
                  <ScrollArea className="scroll-modern h-full">
                    <div className="p-4">
                      <CommentSection
                        comments={task.comments}
                        taskId={task.id}
                        projectMembers={effectiveMembers}
                        onCountChange={setCommentCount}
                      />
                    </div>
                  </ScrollArea>
                </TabsContent>

                <TabsContent value="attachments" className="lg:flex-1 lg:overflow-hidden mt-0">
                  <ScrollArea className="scroll-modern h-full">
                    <div className="p-4">
                      <AttachmentList taskId={task.id} projectId={projectId} onCountChange={setAttachmentCount} />
                    </div>
                  </ScrollArea>
                </TabsContent>

                {showReplyTab && (
                  <TabsContent value="reply" className="lg:flex-1 lg:overflow-hidden mt-0">
                    <ScrollArea className="scroll-modern h-full">
                      <div className="p-4">
                        <EmailReplyPanel taskId={task.id} />
                      </div>
                    </ScrollArea>
                  </TabsContent>
                )}
              </Tabs>
            </div>
          </div>
        ) : (
          <div className="flex h-[500px] items-center justify-center">
            <p className="text-muted-foreground">Task not found</p>
          </div>
        )}
      </DialogContent>

      {/* Cross-project move dialog — rendered outside DialogContent to
          avoid nesting issues. Admin/manager only; gate is on the
          trigger button, but harmless if the dialog renders unmounted. */}
      {task && task.project && isAdminOrManager && (
        <MoveTaskToProjectDialog
          open={isMoveDialogOpen}
          onOpenChange={setIsMoveDialogOpen}
          taskId={task.id}
          currentProjectId={task.projectId}
          currentProjectName={task.project.name}
          onMoved={() => closeTaskModal()}
        />
      )}

      {/* Email modal — rendered outside DialogContent to avoid nesting issues */}
      {client && client.contactEmail && task && (
        <SendTaskEmailModal
          open={emailModalOpen}
          onOpenChange={setEmailModalOpen}
          taskId={task.id}
          clientName={client.name}
          contactEmail={client.contactEmail}
          defaultCcEmails={client.ccEmails ?? []}
          defaultTemplateId={task.defaultEmailTemplateId ?? null}
          attachments={(task.attachments ?? []).map((a) => ({
            id: a.id,
            filename: a.originalName,
            mimeType: a.mimeType,
            size: a.size,
          }))}
        />
      )}
    </Dialog>
  );
}

// ---- Task Links Section ----

function TaskLinksSection({
  taskId,
  links,
  onLinksChange,
  isPending,
  startTransition,
}: {
  taskId: string;
  links: TaskLinkType[];
  onLinksChange: (links: TaskLinkType[]) => void;
  isPending: boolean;
  startTransition: React.TransitionStartFunction;
}) {
  const [addingLink, setAddingLink] = useState(false);
  const [newUrl, setNewUrl] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editUrl, setEditUrl] = useState("");
  const [editTitle, setEditTitle] = useState("");

  const handleAdd = () => {
    if (!newUrl.trim()) return;
    const url = newUrl.trim();
    const title = newTitle.trim() || null;
    setNewUrl("");
    setNewTitle("");
    setAddingLink(false);
    startTransition(async () => {
      const result = await addTaskLink(taskId, url, title);
      if (result.success && result.link) {
        onLinksChange([...links, result.link]);
      }
    });
  };

  const handleSave = (linkId: string) => {
    if (!editUrl.trim()) return;
    const url = editUrl.trim();
    const title = editTitle.trim() || null;
    onLinksChange(links.map((l) => (l.id === linkId ? { ...l, url, title } : l)));
    setEditingId(null);
    startTransition(async () => {
      await updateTaskLink(linkId, url, title);
    });
  };

  const handleRemove = (linkId: string) => {
    onLinksChange(links.filter((l) => l.id !== linkId));
    startTransition(async () => {
      await removeTaskLink(linkId);
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label className="flex items-center gap-1.5 text-sm font-medium">
          <Link2 className="h-4 w-4" />
          Links {links.length > 0 && <span className="text-muted-foreground font-normal">({links.length})</span>}
        </Label>
        {!addingLink && (
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => setAddingLink(true)}
            disabled={isPending}
            title="Add link"
          >
            <Plus className="h-4 w-4" />
          </Button>
        )}
      </div>

      {links.length > 0 && (
        <div className="space-y-1">
          {links.map((link) =>
            editingId === link.id ? (
              <div key={link.id} className="flex gap-1.5">
                <Input
                  autoFocus
                  value={editUrl}
                  onChange={(e) => setEditUrl(e.target.value)}
                  placeholder="https://..."
                  className="h-7 text-xs flex-1"
                  disabled={isPending}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSave(link.id);
                    else if (e.key === "Escape") setEditingId(null);
                  }}
                />
                <Input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="Display title"
                  className="h-7 text-xs w-28"
                  disabled={isPending}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSave(link.id);
                    else if (e.key === "Escape") setEditingId(null);
                  }}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0 text-green-600"
                  onClick={() => handleSave(link.id)}
                  disabled={isPending || !editUrl.trim()}
                >
                  <Check className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => setEditingId(null)}
                  disabled={isPending}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : (
              <div key={link.id} className="flex items-center gap-1.5 min-w-0 group">
                <ExternalLink className="h-3 w-3 text-muted-foreground shrink-0" />
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:underline truncate flex-1 min-w-0"
                >
                  {link.title || link.url}
                </a>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 opacity-0 group-hover:opacity-100 shrink-0"
                  onClick={() => {
                    setEditingId(link.id);
                    setEditUrl(link.url);
                    setEditTitle(link.title || "");
                  }}
                  disabled={isPending}
                  title="Edit"
                >
                  <Link2 className="h-3 w-3" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 opacity-0 group-hover:opacity-100 shrink-0 text-destructive"
                  onClick={() => handleRemove(link.id)}
                  disabled={isPending}
                  title="Remove"
                >
                  <X className="h-3 w-3" />
                </Button>
              </div>
            )
          )}
        </div>
      )}

      {addingLink && (
        <div className="flex gap-1.5">
          <Input
            autoFocus
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="https://..."
            className="h-7 text-xs flex-1"
            disabled={isPending}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newUrl.trim()) handleAdd();
              else if (e.key === "Escape") { setAddingLink(false); setNewUrl(""); setNewTitle(""); }
            }}
          />
          <Input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Display title"
            className="h-7 text-xs w-28"
            disabled={isPending}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newUrl.trim()) handleAdd();
              else if (e.key === "Escape") { setAddingLink(false); setNewUrl(""); setNewTitle(""); }
            }}
          />
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0 text-green-600"
            onClick={handleAdd}
            disabled={isPending || !newUrl.trim()}
          >
            <Check className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0"
            onClick={() => { setAddingLink(false); setNewUrl(""); setNewTitle(""); }}
            disabled={isPending}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
    </div>
  );
}
