"use client";

import { useState, useTransition, useActionState, useEffect, useCallback } from "react";
import {
  DndContext,
  DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Separator } from "@/components/ui/separator";
import { UserAvatar } from "@/components/shared/user-avatar";
import { EmailTemplateSelect } from "@/components/task/email-template-select";
import {
  ArrowLeft,
  Plus,
  Trash2,
  ChevronDown,
  ChevronRight,
  Loader2,
  AlertCircle,
  User,
  Building2,
  GripVertical,
  Calendar,
  Link2,
  ExternalLink,
  Check,
  X,
  Search,
  Mail,
} from "lucide-react";
import { Priority } from "@prisma/client";
import {
  createTemplate,
  updateTemplate,
  addTemplateColumn,
  updateTemplateColumn,
  deleteTemplateColumn,
  addTemplateTask,
  updateTemplateTask,
  deleteTemplateTask,
  addTemplateSubtask,
  updateTemplateSubtask,
  deleteTemplateSubtask,
  reorderTemplateTask,
  addTemplateSubtaskLink,
  updateTemplateSubtaskLink,
  removeTemplateSubtaskLink,
  reorderTemplateSubtask,
  TemplateState,
} from "@/actions/templates";
import { toast } from "sonner";

// ---- Types ----

interface AssignableUser {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: string;
}

interface DepartmentWithUsers {
  id: string;
  name: string;
  users: AssignableUser[];
}

interface TemplateLinkData {
  id: string;
  url: string;
  title: string | null;
  position: number;
}

interface TemplateSubtaskData {
  id: string;
  title: string;
  description: string | null;
  position: number;
  assigneeId: string | null;
  assignee?: { id: string; name: string | null; email: string; image: string | null } | null;
  links: TemplateLinkData[];
}

interface TemplateTaskData {
  id: string;
  title: string;
  description: string | null;
  position: number;
  priority: Priority;
  dueDays: number | null;
  columnId: string;
  defaultEmailTemplateId: string | null;
  defaultEmailTemplate: { id: string; name: string } | null;
  assignees: { id: string; name: string | null; email: string; image: string | null }[];
  departments: { id: string; name: string }[];
  subtasks: TemplateSubtaskData[];
}

interface TemplateColumnData {
  id: string;
  name: string;
  position: number;
  color: string;
  tasks: TemplateTaskData[];
}

interface TemplateData {
  id: string;
  name: string;
  description: string | null;
  columns: TemplateColumnData[];
}

interface TemplateBuilderProps {
  template?: TemplateData;
  users: AssignableUser[];
  departments: DepartmentWithUsers[];
}

// ---- Priority config ----

const PRIORITY_OPTIONS: { value: Priority; label: string; color: string }[] = [
  { value: "LOW", label: "Low", color: "bg-green-500" },
  { value: "MEDIUM", label: "Medium", color: "bg-yellow-500" },
  { value: "HIGH", label: "High", color: "bg-orange-500" },
  { value: "URGENT", label: "Urgent", color: "bg-red-500" },
];

const COLUMN_COLORS = [
  "#6366f1", "#3b82f6", "#06b6d4", "#10b981", "#22c55e",
  "#eab308", "#f59e0b", "#f97316", "#ef4444", "#ec4899",
  "#8b5cf6", "#6b7280",
];

// ---- Main Component ----

const initialState: TemplateState = {};

export function TemplateBuilder({ template, users, departments }: TemplateBuilderProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // For new template creation
  const [state, formAction, isCreating] = useActionState(async (_prev: TemplateState, formData: FormData) => {
    const result = await createTemplate(_prev, formData);
    if (result.success && result.templateId) {
      router.push(`/templates/${result.templateId}/edit`);
    }
    return result;
  }, initialState);

  // If we have an existing template, show the full editor
  if (template) {
    return (
      <TemplateEditor
        template={template}
        users={users}
        departments={departments}
      />
    );
  }

  // New template form
  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6">
      <Link
        href="/templates"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Templates
      </Link>

      <Card>
        <CardHeader>
          <CardTitle>Create New Template</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={formAction} className="space-y-4">
            {state.error && (
              <div className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                <AlertCircle className="h-4 w-4" />
                {state.error}
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="name">Template Name</Label>
              <Input
                id="name"
                name="name"
                placeholder="e.g. SEO Template"
                required
                disabled={isCreating}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">Description (optional)</Label>
              <Textarea
                id="description"
                name="description"
                placeholder="What is this template for?"
                disabled={isCreating}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" asChild>
                <Link href="/templates">Cancel</Link>
              </Button>
              <Button type="submit" disabled={isCreating}>
                {isCreating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create & Edit
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

// ---- Template Editor (for existing templates) ----

function TemplateEditor({
  template,
  users,
  departments,
}: {
  template: TemplateData;
  users: AssignableUser[];
  departments: DepartmentWithUsers[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [editName, setEditName] = useState(template.name);
  const [editDesc, setEditDesc] = useState(template.description || "");

  // Track which tasks are expanded
  const [expandedTasks, setExpandedTasks] = useState<Set<string>>(new Set());

  // Per-column task order (for optimistic DnD reordering)
  const [localTasksMap, setLocalTasksMap] = useState<Map<string, TemplateTaskData[]>>(() => {
    const map = new Map<string, TemplateTaskData[]>();
    template.columns.forEach((col) => map.set(col.id, [...col.tasks]));
    return map;
  });

  // Sync local order when server data refreshes
  useEffect(() => {
    const map = new Map<string, TemplateTaskData[]>();
    template.columns.forEach((col) => map.set(col.id, [...col.tasks]));
    setLocalTasksMap(map);
  }, [template]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const handleReorderTask = useCallback(
    (columnId: string, event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const tasks = localTasksMap.get(columnId) || [];
      const oldIndex = tasks.findIndex((t) => t.id === active.id);
      const newIndex = tasks.findIndex((t) => t.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;

      const reordered = arrayMove(tasks, oldIndex, newIndex);
      setLocalTasksMap((prev) => new Map(prev).set(columnId, reordered));

      startTransition(async () => {
        const result = await reorderTemplateTask(active.id as string, columnId, newIndex);
        if (result.error) {
          toast.error(result.error);
          setLocalTasksMap((prev) => new Map(prev).set(columnId, tasks));
        } else {
          router.refresh();
        }
      });
    },
    [localTasksMap, router, startTransition]
  );

  const toggleExpand = (taskId: string) => {
    setExpandedTasks((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const handleSaveDetails = () => {
    startTransition(async () => {
      const result = await updateTemplate(template.id, {
        name: editName,
        description: editDesc,
      });
      if (result.success) {
        toast.success("Template updated");
        router.refresh();
      } else {
        toast.error(result.error || "Failed to update");
      }
    });
  };

  const handleAddColumn = () => {
    startTransition(async () => {
      const result = await addTemplateColumn(
        template.id,
        "New Column",
        COLUMN_COLORS[template.columns.length % COLUMN_COLORS.length]
      );
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to add column");
    });
  };

  const handleDeleteColumn = (columnId: string) => {
    startTransition(async () => {
      const result = await deleteTemplateColumn(columnId);
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to delete column");
    });
  };

  const handleUpdateColumn = (columnId: string, data: { name?: string; color?: string }) => {
    startTransition(async () => {
      const result = await updateTemplateColumn(columnId, data);
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to update column");
    });
  };

  const handleAddTask = (columnId: string) => {
    startTransition(async () => {
      const result = await addTemplateTask(template.id, columnId, "New Task");
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to add task");
    });
  };

  const handleDeleteTask = (taskId: string) => {
    startTransition(async () => {
      const result = await deleteTemplateTask(taskId);
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to delete task");
    });
  };

  const handleUpdateTask = (
    taskId: string,
    data: {
      title?: string;
      description?: string | null;
      priority?: Priority;
      dueDays?: number | null;
      assigneeIds?: string[];
      departmentIds?: string[];
      defaultEmailTemplateId?: string | null;
    }
  ) => {
    startTransition(async () => {
      const result = await updateTemplateTask(taskId, data);
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to update task");
    });
  };

  const handleAddSubtask = (taskId: string) => {
    startTransition(async () => {
      const result = await addTemplateSubtask(taskId, "New Subtask");
      if (result.success) {
        setExpandedTasks((prev) => new Set(prev).add(taskId));
        router.refresh();
      } else toast.error(result.error || "Failed to add subtask");
    });
  };

  const handleDeleteSubtask = (subtaskId: string) => {
    startTransition(async () => {
      const result = await deleteTemplateSubtask(subtaskId);
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to delete subtask");
    });
  };

  const handleUpdateSubtask = (
    subtaskId: string,
    data: { title?: string; assigneeId?: string | null; description?: string | null }
  ) => {
    startTransition(async () => {
      const result = await updateTemplateSubtask(subtaskId, data);
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to update subtask");
    });
  };

  const handleAddSubtaskLink = (subtaskId: string, url: string, title: string | null) => {
    startTransition(async () => {
      const result = await addTemplateSubtaskLink(subtaskId, url, title);
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to add link");
    });
  };

  const handleSaveSubtaskLink = (linkId: string, url: string, title: string | null) => {
    startTransition(async () => {
      const result = await updateTemplateSubtaskLink(linkId, url, title);
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to update link");
    });
  };

  const handleRemoveSubtaskLink = (linkId: string) => {
    startTransition(async () => {
      const result = await removeTemplateSubtaskLink(linkId);
      if (result.success) router.refresh();
      else toast.error(result.error || "Failed to remove link");
    });
  };

  const handleReorderSubtask = useCallback(
    (taskId: string, event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      // Find the task and compute new index before optimistic update
      const allTasks = [...localTasksMap.values()].flat();
      const task = allTasks.find((t) => t.id === taskId);
      if (!task) return;
      const oldIdx = task.subtasks.findIndex((s) => s.id === active.id);
      const newIdx = task.subtasks.findIndex((s) => s.id === over.id);
      if (oldIdx === -1 || newIdx === -1) return;

      // Optimistically reorder subtasks within the task
      setLocalTasksMap((prev) => {
        const next = new Map(prev);
        for (const [colId, tasks] of next.entries()) {
          const taskIdx = tasks.findIndex((t) => t.id === taskId);
          if (taskIdx === -1) continue;
          const t = tasks[taskIdx];
          const reordered = arrayMove(t.subtasks, oldIdx, newIdx);
          const updatedTasks = [...tasks];
          updatedTasks[taskIdx] = { ...t, subtasks: reordered };
          next.set(colId, updatedTasks);
          break;
        }
        return next;
      });

      startTransition(async () => {
        const result = await reorderTemplateSubtask(active.id as string, taskId, newIdx);
        if (result.error) {
          toast.error(result.error);
          router.refresh();
        } else {
          router.refresh();
        }
      });
    },
    [localTasksMap, router, startTransition]
  );

  return (
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      <Link
        href="/templates"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Templates
      </Link>

      {/* Template Details */}
      <Card>
        <CardHeader>
          <CardTitle>Template Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="edit-name">Name</Label>
            <Input
              id="edit-name"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              disabled={isPending}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-desc">Description</Label>
            <Textarea
              id="edit-desc"
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              disabled={isPending}
            />
          </div>
          <Button
            onClick={handleSaveDetails}
            disabled={isPending || (editName === template.name && editDesc === (template.description || ""))}
            size="sm"
          >
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save Details
          </Button>
        </CardContent>
      </Card>

      {/* Columns */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle>Columns</CardTitle>
          <Button variant="outline" size="sm" onClick={handleAddColumn} disabled={isPending}>
            <Plus className="mr-1 h-4 w-4" />
            Add Column
          </Button>
        </CardHeader>
        <CardContent>
          {template.columns.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">
              No columns yet. Add a column to start defining tasks.
            </p>
          ) : (
            <div className="space-y-2">
              {template.columns.map((col) => (
                <ColumnRow
                  key={col.id}
                  column={col}
                  onUpdate={handleUpdateColumn}
                  onDelete={handleDeleteColumn}
                  isPending={isPending}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Tasks by Column */}
      {template.columns.map((col) => (
        <Card key={col.id}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <div className="flex items-center gap-2">
              <div
                className="h-3 w-3 rounded-full"
                style={{ backgroundColor: col.color }}
              />
              <CardTitle className="text-base">{col.name}</CardTitle>
              <Badge variant="secondary" className="text-xs">
                {col.tasks.length} tasks
              </Badge>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleAddTask(col.id)}
              disabled={isPending}
            >
              <Plus className="mr-1 h-4 w-4" />
              Add Task
            </Button>
          </CardHeader>
          <CardContent>
            {(localTasksMap.get(col.id) ?? col.tasks).length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">
                No tasks in this column yet.
              </p>
            ) : (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={(e) => handleReorderTask(col.id, e)}
              >
                <SortableContext
                  items={(localTasksMap.get(col.id) ?? col.tasks).map((t) => t.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="space-y-3">
                    {(localTasksMap.get(col.id) ?? col.tasks).map((task) => (
                      <SortableTaskRow
                        key={task.id}
                        task={task}
                        expanded={expandedTasks.has(task.id)}
                        onToggleExpand={() => toggleExpand(task.id)}
                        onUpdateTask={handleUpdateTask}
                        onDeleteTask={handleDeleteTask}
                        onAddSubtask={handleAddSubtask}
                        onUpdateSubtask={handleUpdateSubtask}
                        onDeleteSubtask={handleDeleteSubtask}
                        onReorderSubtask={(e) => handleReorderSubtask(task.id, e)}
                        onAddSubtaskLink={handleAddSubtaskLink}
                        onSaveSubtaskLink={handleSaveSubtaskLink}
                        onRemoveSubtaskLink={handleRemoveSubtaskLink}
                        users={users}
                        departments={departments}
                        isPending={isPending}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

// ---- Column Row ----

function ColumnRow({
  column,
  onUpdate,
  onDelete,
  isPending,
}: {
  column: TemplateColumnData;
  onUpdate: (id: string, data: { name?: string; color?: string }) => void;
  onDelete: (id: string) => void;
  isPending: boolean;
}) {
  const [name, setName] = useState(column.name);

  return (
    <div className="flex items-center gap-2 p-2 rounded-md border">
      <Popover>
        <PopoverTrigger asChild>
          <button
            className="h-6 w-6 rounded-full border-2 border-background shadow-sm shrink-0"
            style={{ backgroundColor: column.color }}
          />
        </PopoverTrigger>
        <PopoverContent className="w-auto p-2" align="start">
          <div className="grid grid-cols-6 gap-1">
            {COLUMN_COLORS.map((c) => (
              <button
                key={c}
                className="h-6 w-6 rounded-full border-2 border-transparent hover:border-foreground/30 transition-colors"
                style={{ backgroundColor: c }}
                onClick={() => onUpdate(column.id, { color: c })}
              />
            ))}
          </div>
        </PopoverContent>
      </Popover>
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => {
          if (name !== column.name && name.trim()) {
            onUpdate(column.id, { name: name.trim() });
          }
        }}
        className="h-8 flex-1"
        disabled={isPending}
      />
      <Badge variant="secondary" className="text-xs shrink-0">
        {column.tasks.length}
      </Badge>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 text-muted-foreground hover:text-destructive shrink-0"
        onClick={() => onDelete(column.id)}
        disabled={isPending}
      >
        <Trash2 className="h-4 w-4" />
      </Button>
    </div>
  );
}

// ---- Sortable Task Row wrapper ----

function SortableTaskRow(props: React.ComponentProps<typeof TaskRow>) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: props.task.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <TaskRow {...props} dragHandleProps={{ ...attributes, ...listeners }} />
    </div>
  );
}

// ---- Task Row ----

function TaskRow({
  task,
  expanded,
  onToggleExpand,
  onUpdateTask,
  onDeleteTask,
  onAddSubtask,
  onUpdateSubtask,
  onDeleteSubtask,
  onReorderSubtask,
  onAddSubtaskLink,
  onSaveSubtaskLink,
  onRemoveSubtaskLink,
  users,
  departments,
  isPending,
  dragHandleProps,
}: {
  task: TemplateTaskData;
  expanded: boolean;
  onToggleExpand: () => void;
  onUpdateTask: (id: string, data: {
    title?: string;
    description?: string | null;
    priority?: Priority;
    dueDays?: number | null;
    assigneeIds?: string[];
    departmentIds?: string[];
    defaultEmailTemplateId?: string | null;
  }) => void;
  onDeleteTask: (id: string) => void;
  onAddSubtask: (taskId: string) => void;
  onUpdateSubtask: (id: string, data: { title?: string; assigneeId?: string | null; description?: string | null }) => void;
  onDeleteSubtask: (id: string) => void;
  onReorderSubtask: (event: DragEndEvent) => void;
  onAddSubtaskLink: (subtaskId: string, url: string, title: string | null) => void;
  onSaveSubtaskLink: (linkId: string, url: string, title: string | null) => void;
  onRemoveSubtaskLink: (linkId: string) => void;
  users: AssignableUser[];
  departments: DepartmentWithUsers[];
  isPending: boolean;
  dragHandleProps?: React.HTMLAttributes<HTMLButtonElement>;
}) {
  const [title, setTitle] = useState(task.title);
  const [desc, setDesc] = useState(task.description || "");
  const subtaskSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));

  return (
    <div className="border rounded-lg">
      {/* Task header */}
      <div className="flex items-center gap-2 p-3">
        <button
          {...dragHandleProps}
          className="text-muted-foreground hover:text-muted-foreground shrink-0 cursor-grab active:cursor-grabbing touch-none"
          tabIndex={-1}
          aria-label="Drag to reorder"
        >
          <GripVertical className="h-4 w-4" />
        </button>
        <button onClick={onToggleExpand} className="text-muted-foreground shrink-0">
          {expanded ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
        </button>

        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            if (title !== task.title && title.trim()) {
              onUpdateTask(task.id, { title: title.trim() });
            }
          }}
          className="h-8 flex-1 font-medium"
          disabled={isPending}
        />

        {/* Priority */}
        <Select
          value={task.priority}
          onValueChange={(val) => onUpdateTask(task.id, { priority: val as Priority })}
          disabled={isPending}
        >
          <SelectTrigger className="w-28 h-8">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PRIORITY_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                <span className="flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${opt.color}`} />
                  {opt.label}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Due Days */}
        <div className="flex items-center gap-1 shrink-0">
          <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
          <Input
            type="number"
            min={0}
            placeholder="Days"
            value={task.dueDays ?? ""}
            onChange={(e) => {
              const val = e.target.value === "" ? null : parseInt(e.target.value, 10);
              onUpdateTask(task.id, { dueDays: val && val > 0 ? val : null });
            }}
            className="h-8 w-16 text-xs"
            disabled={isPending}
            title="Due days from creation"
          />
        </div>

        {/* Assignees popover */}
        <AssigneePopover
          selectedIds={task.assignees.map((a) => a.id)}
          users={users}
          onUpdate={(ids) => onUpdateTask(task.id, { assigneeIds: ids })}
          isPending={isPending}
        />

        {/* Departments popover */}
        <DepartmentPopover
          selectedIds={task.departments.map((d) => d.id)}
          departments={departments}
          onUpdate={(ids) => onUpdateTask(task.id, { departmentIds: ids })}
          isPending={isPending}
        />

        {/* Default email template chip — shown when one is pre-attached */}
        {task.defaultEmailTemplate && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/12 text-sky-500 ring-1 ring-inset ring-sky-500/25 text-xs shrink-0"
            title="Will pre-fill on new projects"
          >
            <Mail className="h-3 w-3" />
            <span className="max-w-[120px] truncate">{task.defaultEmailTemplate.name}</span>
          </span>
        )}

        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground hover:text-destructive shrink-0"
          onClick={() => onDeleteTask(task.id)}
          disabled={isPending}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      {/* Expanded content */}
      {expanded && (
        <div className="px-3 pb-3 space-y-3 border-t pt-3 ml-6">
          {/* Description */}
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Description</Label>
            <Textarea
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              onBlur={() => {
                const newDesc = desc.trim() || null;
                if (newDesc !== task.description) {
                  onUpdateTask(task.id, { description: newDesc });
                }
              }}
              placeholder="Optional description..."
              className="min-h-[60px] text-sm"
              disabled={isPending}
            />
          </div>

          {/* Default email template — pre-fills on new projects created from this template */}
          <EmailTemplateSelect
            value={task.defaultEmailTemplateId}
            onChange={(next) => onUpdateTask(task.id, { defaultEmailTemplateId: next })}
            labelText="Default email template (pre-fills on new projects)"
            disabled={isPending}
          />

          {/* Subtasks */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label className="text-xs text-muted-foreground">
                Subtasks ({task.subtasks.length})
              </Label>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => onAddSubtask(task.id)}
                disabled={isPending}
              >
                <Plus className="mr-1 h-3 w-3" />
                Add Subtask
              </Button>
            </div>
            <DndContext
              sensors={subtaskSensors}
              collisionDetection={closestCenter}
              onDragEnd={onReorderSubtask}
            >
              <SortableContext
                items={task.subtasks.map((s) => s.id)}
                strategy={verticalListSortingStrategy}
              >
                {task.subtasks.map((sub) => (
                  <SortableSubtaskRow
                    key={sub.id}
                    subtask={sub}
                    users={users}
                    onUpdate={onUpdateSubtask}
                    onDelete={onDeleteSubtask}
                    onAddLink={(url, title) => onAddSubtaskLink(sub.id, url, title)}
                    onSaveLink={(linkId, url, title) => onSaveSubtaskLink(linkId, url, title)}
                    onRemoveLink={(linkId) => onRemoveSubtaskLink(linkId)}
                    isPending={isPending}
                  />
                ))}
              </SortableContext>
            </DndContext>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Sortable Subtask Row wrapper ----

function SortableSubtaskRow(props: React.ComponentProps<typeof SubtaskRow>) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: props.subtask.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <SubtaskRow {...props} dragHandleProps={{ ...attributes, ...listeners }} />
    </div>
  );
}

// ---- Subtask Row ----

function SubtaskRow({
  subtask,
  users,
  onUpdate,
  onDelete,
  onAddLink,
  onSaveLink,
  onRemoveLink,
  isPending,
  dragHandleProps,
}: {
  subtask: TemplateSubtaskData;
  users: AssignableUser[];
  onUpdate: (id: string, data: { title?: string; assigneeId?: string | null; description?: string | null }) => void;
  onDelete: (id: string) => void;
  onAddLink: (url: string, title: string | null) => void;
  onSaveLink: (linkId: string, url: string, title: string | null) => void;
  onRemoveLink: (linkId: string) => void;
  isPending: boolean;
  dragHandleProps?: React.HTMLAttributes<HTMLButtonElement>;
}) {
  const [title, setTitle] = useState(subtask.title);
  const [expanded, setExpanded] = useState(false);
  const [desc, setDesc] = useState(subtask.description || "");
  const [addingLink, setAddingLink] = useState(false);
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null);
  const [editUrl, setEditUrl] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [assigneeSearch, setAssigneeSearch] = useState("");

  useEffect(() => {
    setDesc(subtask.description || "");
  }, [subtask.description]);

  const assignee = subtask.assignee ?? (subtask.assigneeId ? users.find((u) => u.id === subtask.assigneeId) : null);
  const filteredAssignees = users.filter((u) => {
    const q = assigneeSearch.toLowerCase();
    return !q || (u.name ?? "").toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
  });

  return (
    <div className="pl-2 space-y-1">
      <div className="flex items-center gap-2">
        <button
          {...dragHandleProps}
          className="text-muted-foreground hover:text-muted-foreground shrink-0 cursor-grab active:cursor-grabbing touch-none"
          tabIndex={-1}
          aria-label="Drag to reorder subtask"
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-muted-foreground hover:text-muted-foreground shrink-0"
        >
          {expanded ? (
            <ChevronDown className="h-3 w-3" />
          ) : (
            <ChevronRight className="h-3 w-3" />
          )}
        </button>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            if (title !== subtask.title && title.trim()) {
              onUpdate(subtask.id, { title: title.trim() });
            }
          }}
          className="h-7 flex-1 text-sm"
          disabled={isPending}
        />
        <Popover open={assigneeOpen} onOpenChange={(o) => { setAssigneeOpen(o); if (!o) setAssigneeSearch(""); }}>
          <PopoverTrigger asChild>
            <button
              disabled={isPending}
              className="flex items-center gap-1 h-7 px-2 rounded-md border border-input bg-background text-xs shrink-0 hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed w-32"
            >
              {assignee ? (
                <>
                  <UserAvatar name={assignee.name} image={assignee.image} className="h-4 w-4 shrink-0" />
                  <span className="truncate">{assignee.name || assignee.email.split("@")[0]}</span>
                </>
              ) : (
                <>
                  <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <span className="text-muted-foreground">Assign</span>
                </>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-56 p-2" align="end">
            <div className="relative mb-2">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search members..."
                value={assigneeSearch}
                onChange={(e) => setAssigneeSearch(e.target.value)}
                className="h-8 pl-7 text-sm"
              />
            </div>
            <div className="space-y-0.5 max-h-48 overflow-y-auto">
              <button
                onClick={() => { onUpdate(subtask.id, { assigneeId: null }); setAssigneeOpen(false); }}
                className="flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-sm hover:bg-accent text-muted-foreground"
              >
                <User className="h-4 w-4" />
                No assignee
              </button>
              {filteredAssignees.map((u) => (
                <button
                  key={u.id}
                  onClick={() => { onUpdate(subtask.id, { assigneeId: u.id }); setAssigneeOpen(false); }}
                  className={`flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-sm hover:bg-accent ${subtask.assigneeId === u.id ? "bg-accent" : ""}`}
                >
                  <UserAvatar name={u.name} image={u.image} className="h-5 w-5" />
                  <span className="truncate">{u.name || u.email}</span>
                  {subtask.assigneeId === u.id && <Check className="h-3.5 w-3.5 ml-auto shrink-0 text-primary" />}
                </button>
              ))}
              {filteredAssignees.length === 0 && assigneeSearch && (
                <p className="text-xs text-muted-foreground text-center py-2">No members found</p>
              )}
            </div>
          </PopoverContent>
        </Popover>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
          onClick={() => onDelete(subtask.id)}
          disabled={isPending}
        >
          <Trash2 className="h-3 w-3" />
        </Button>
      </div>

      {expanded && (
        <div className="ml-5 space-y-2 pb-1">
          <Textarea
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            onBlur={() => {
              const newDesc = desc.trim() || null;
              if (newDesc !== subtask.description) {
                onUpdate(subtask.id, { description: newDesc });
              }
            }}
            placeholder="Subtask description..."
            className="min-h-[52px] text-xs"
            disabled={isPending}
          />

          {/* Links */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                <Link2 className="h-3 w-3" /> Links
              </span>
              {!addingLink && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-5 text-[10px] px-1.5"
                  onClick={() => setAddingLink(true)}
                  disabled={isPending}
                >
                  <Plus className="h-3 w-3 mr-0.5" /> Add
                </Button>
              )}
            </div>
            {subtask.links.map((link) => (
              <div key={link.id}>
                {editingLinkId === link.id ? (
                  <div className="flex gap-1.5">
                    <Input
                      autoFocus
                      value={editUrl}
                      onChange={(e) => setEditUrl(e.target.value)}
                      placeholder="https://..."
                      className="h-7 text-xs flex-1"
                      disabled={isPending}
                    />
                    <Input
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="Display title"
                      className="h-7 text-xs w-28"
                      disabled={isPending}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-green-600 shrink-0"
                      onClick={() => {
                        if (editUrl.trim()) {
                          onSaveLink(link.id, editUrl, editTitle || null);
                          setEditingLinkId(null);
                        }
                      }}
                      disabled={isPending || !editUrl.trim()}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 shrink-0"
                      onClick={() => setEditingLinkId(null)}
                      disabled={isPending}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 group">
                    <ExternalLink className="h-3 w-3 text-muted-foreground shrink-0" />
                    <span className="text-xs text-primary truncate flex-1">{link.title || link.url}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-5 w-5 opacity-0 group-hover:opacity-100 shrink-0"
                      onClick={() => {
                        setEditingLinkId(link.id);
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
                      onClick={() => onRemoveLink(link.id)}
                      disabled={isPending}
                      title="Remove"
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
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
                    if (e.key === "Enter" && newUrl.trim()) {
                      onAddLink(newUrl, newTitle || null);
                      setNewUrl("");
                      setNewTitle("");
                      setAddingLink(false);
                    } else if (e.key === "Escape") {
                      setAddingLink(false);
                    }
                  }}
                />
                <Input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Display title"
                  className="h-7 text-xs w-28"
                  disabled={isPending}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newUrl.trim()) {
                      onAddLink(newUrl, newTitle || null);
                      setNewUrl("");
                      setNewTitle("");
                      setAddingLink(false);
                    } else if (e.key === "Escape") {
                      setAddingLink(false);
                    }
                  }}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-green-600 shrink-0"
                  onClick={() => {
                    if (newUrl.trim()) {
                      onAddLink(newUrl, newTitle || null);
                      setNewUrl("");
                      setNewTitle("");
                      setAddingLink(false);
                    }
                  }}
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
        </div>
      )}
    </div>
  );
}

// ---- Assignee Popover ----

function AssigneePopover({
  selectedIds,
  users,
  onUpdate,
  isPending,
}: {
  selectedIds: string[];
  users: AssignableUser[];
  onUpdate: (ids: string[]) => void;
  isPending: boolean;
}) {
  const [localIds, setLocalIds] = useState<string[]>(selectedIds);
  const [search, setSearch] = useState("");

  useEffect(() => {
    setLocalIds(selectedIds);
  }, [selectedIds]);

  const toggle = (id: string) => {
    const next = localIds.includes(id)
      ? localIds.filter((i) => i !== id)
      : [...localIds, id];
    setLocalIds(next);
  };

  const handleClose = (open: boolean) => {
    if (!open) {
      setSearch("");
      // Save on close if changed
      const changed =
        localIds.length !== selectedIds.length ||
        localIds.some((id) => !selectedIds.includes(id));
      if (changed) onUpdate(localIds);
    }
  };

  const filteredUsers = users.filter((u) => {
    const q = search.toLowerCase();
    return !q || (u.name ?? "").toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
  });

  return (
    <Popover onOpenChange={handleClose}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1" disabled={isPending}>
          <User className="h-3.5 w-3.5" />
          {selectedIds.length > 0 && (
            <Badge variant="secondary" className="h-4 px-1 text-[10px]">
              {selectedIds.length}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-2" align="end">
        <div className="relative mb-2">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search members..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 pl-7 text-sm"
          />
        </div>
        <div className="space-y-1 max-h-[200px] overflow-y-auto">
          {filteredUsers.map((user) => (
            <label
              key={user.id}
              className="flex items-center gap-2 p-1.5 rounded hover:bg-muted cursor-pointer"
            >
              <Checkbox
                checked={localIds.includes(user.id)}
                onCheckedChange={() => toggle(user.id)}
              />
              <UserAvatar
                name={user.name}
                image={user.image}
                className="h-5 w-5"
              />
              <span className="text-sm truncate">{user.name || user.email}</span>
            </label>
          ))}
          {filteredUsers.length === 0 && (
            <p className="text-xs text-muted-foreground text-center py-1">No members found</p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---- Department Popover ----

function DepartmentPopover({
  selectedIds,
  departments,
  onUpdate,
  isPending,
}: {
  selectedIds: string[];
  departments: DepartmentWithUsers[];
  onUpdate: (ids: string[]) => void;
  isPending: boolean;
}) {
  const [localIds, setLocalIds] = useState<string[]>(selectedIds);
  const [search, setSearch] = useState("");

  useEffect(() => {
    setLocalIds(selectedIds);
  }, [selectedIds]);

  const toggle = (id: string) => {
    const next = localIds.includes(id)
      ? localIds.filter((i) => i !== id)
      : [...localIds, id];
    setLocalIds(next);
  };

  const handleClose = (open: boolean) => {
    if (!open) {
      setSearch("");
      const changed =
        localIds.length !== selectedIds.length ||
        localIds.some((id) => !selectedIds.includes(id));
      if (changed) onUpdate(localIds);
    }
  };

  if (departments.length === 0) return null;

  const filteredDepts = departments.filter((d) =>
    !search || d.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <Popover onOpenChange={handleClose}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1" disabled={isPending}>
          <Building2 className="h-3.5 w-3.5" />
          {selectedIds.length > 0 && (
            <Badge variant="secondary" className="h-4 px-1 text-[10px]">
              {selectedIds.length}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-2" align="end">
        <div className="relative mb-2">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search departments..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 pl-7 text-sm"
          />
        </div>
        <div className="space-y-1 max-h-[200px] overflow-y-auto">
          {filteredDepts.map((dept) => (
            <label
              key={dept.id}
              className="flex items-center gap-2 p-1.5 rounded hover:bg-muted cursor-pointer"
            >
              <Checkbox
                checked={localIds.includes(dept.id)}
                onCheckedChange={() => toggle(dept.id)}
              />
              <span className="text-sm truncate flex-1">{dept.name}</span>
              <Badge variant="secondary" className="text-[10px]">
                {dept.users.length}
              </Badge>
            </label>
          ))}
          {filteredDepts.length === 0 && (
            <p className="text-xs text-muted-foreground text-center py-1">No departments found</p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
