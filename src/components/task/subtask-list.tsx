"use client";

import { useState, useTransition, useEffect } from "react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { SubtaskType, SubtaskLinkType } from "@/types";
import {
  createSubtask,
  toggleSubtask,
  deleteSubtask,
  reorderSubtasks,
  updateSubtaskAssignee,
  updateSubtask,
  updateSubtaskTitle,
  addSubtaskLink,
  updateSubtaskLink,
  removeSubtaskLink,
} from "@/actions/subtasks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { UserAvatar } from "@/components/shared/user-avatar";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GripVertical,
  Link2,
  Plus,
  Trash2,
  Loader2,
  Check,
  X,
  Search,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface ProjectMember {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
}

// ---- Inline link row (for editing an existing link) ----
function LinkRow({
  link,
  onSave,
  onRemove,
  disabled,
}: {
  link: SubtaskLinkType;
  onSave: (id: string, url: string, title: string | null) => void;
  onRemove: (id: string) => void;
  disabled: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(link.url);
  const [title, setTitle] = useState(link.title || "");

  useEffect(() => {
    setUrl(link.url);
    setTitle(link.title || "");
  }, [link.url, link.title]);

  if (!editing) {
    return (
      <div className="flex items-center gap-1.5 min-w-0 group">
        <ExternalLink className="h-3 w-3 text-muted-foreground shrink-0" />
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-xs text-primary hover:underline truncate flex-1 min-w-0"
        >
          {link.title || link.url}
        </a>
        <Button
          variant="ghost"
          size="icon"
          className="h-5 w-5 opacity-0 group-hover:opacity-100 shrink-0"
          onClick={() => setEditing(true)}
          disabled={disabled}
          title="Edit link"
        >
          <Link2 className="h-3 w-3" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-5 w-5 opacity-0 group-hover:opacity-100 shrink-0 text-destructive"
          onClick={() => onRemove(link.id)}
          disabled={disabled}
          title="Remove link"
        >
          <X className="h-3 w-3" />
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex gap-1.5">
        <Input
          autoFocus
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://..."
          className="h-7 text-xs flex-1"
          disabled={disabled}
        />
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Display title"
          className="h-7 text-xs w-28"
          disabled={disabled}
        />
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0 text-green-600"
          onClick={() => {
            if (url.trim()) {
              onSave(link.id, url, title || null);
              setEditing(false);
            }
          }}
          disabled={disabled || !url.trim()}
          title="Save"
        >
          <Check className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0"
          onClick={() => {
            setUrl(link.url);
            setTitle(link.title || "");
            setEditing(false);
          }}
          disabled={disabled}
          title="Cancel"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

// ---- New link input row ----
function NewLinkRow({
  onAdd,
  onCancel,
  disabled,
}: {
  onAdd: (url: string, title: string | null) => void;
  onCancel: () => void;
  disabled: boolean;
}) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");

  return (
    <div className="flex gap-1.5">
      <Input
        autoFocus
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://..."
        className="h-7 text-xs flex-1"
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === "Enter" && url.trim()) {
            onAdd(url, title || null);
          } else if (e.key === "Escape") {
            onCancel();
          }
        }}
      />
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Display title"
        className="h-7 text-xs w-28"
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === "Enter" && url.trim()) {
            onAdd(url, title || null);
          } else if (e.key === "Escape") {
            onCancel();
          }
        }}
      />
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 shrink-0 text-green-600"
        onClick={() => { if (url.trim()) onAdd(url, title || null); }}
        disabled={disabled || !url.trim()}
        title="Add"
      >
        <Check className="h-3.5 w-3.5" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 shrink-0"
        onClick={onCancel}
        disabled={disabled}
        title="Cancel"
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

interface SubtaskItemProps {
  subtask: SubtaskType;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdateTitle: (id: string, title: string) => void;
  onAssigneeChange: (id: string, assigneeId: string | null) => void;
  onUpdateDesc: (id: string, description: string | null) => void;
  onAddLink: (subtaskId: string, url: string, title: string | null) => void;
  onSaveLink: (subtaskId: string, linkId: string, url: string, title: string | null) => void;
  onRemoveLink: (subtaskId: string, linkId: string) => void;
  isPending: boolean;
  pendingSubtaskIds: Set<string>;
  projectMembers: ProjectMember[];
}

function SortableSubtaskItem({
  subtask,
  onToggle,
  onDelete,
  onUpdateTitle,
  onAssigneeChange,
  onUpdateDesc,
  onAddLink,
  onSaveLink,
  onRemoveLink,
  isPending,
  pendingSubtaskIds,
  projectMembers,
}: SubtaskItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: subtask.id });

  const style = { transform: CSS.Transform.toString(transform), transition };

  const [expanded, setExpanded] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState(subtask.title);
  const [desc, setDesc] = useState(subtask.description || "");
  const [addingLink, setAddingLink] = useState(false);
  const [assigneePopoverOpen, setAssigneePopoverOpen] = useState(false);
  const [assigneeSearch, setAssigneeSearch] = useState("");

  useEffect(() => {
    setTitleValue(subtask.title);
  }, [subtask.title]);

  useEffect(() => {
    setDesc(subtask.description || "");
  }, [subtask.description]);

  const isTemp = subtask.id.startsWith("temp-");
  const isDisabled = isTemp || pendingSubtaskIds.has(subtask.id);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "rounded-md border bg-background transition-all duration-200 overflow-hidden min-w-0 w-full",
        isDragging && "opacity-50 shadow-lg scale-105 z-50",
        isTemp && "opacity-70"
      )}
    >
      {/* Main row */}
      <div className="flex items-center gap-2 p-2 min-w-0">
        <button
          {...attributes}
          {...listeners}
          className="cursor-grab touch-none text-muted-foreground hover:text-foreground focus:outline-none shrink-0"
          disabled={isDisabled}
        >
          <GripVertical className="h-4 w-4" />
        </button>
        <Checkbox
          checked={subtask.completed}
          onCheckedChange={() => onToggle(subtask.id)}
          disabled={isDisabled}
          className="shrink-0"
        />
        <div className="flex-1 min-w-0">
          {editingTitle ? (
            <Input
              autoFocus
              value={titleValue}
              onChange={(e) => setTitleValue(e.target.value)}
              onBlur={() => {
                setEditingTitle(false);
                const trimmed = titleValue.trim();
                if (trimmed && trimmed !== subtask.title) {
                  onUpdateTitle(subtask.id, trimmed);
                } else {
                  setTitleValue(subtask.title);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  setTitleValue(subtask.title);
                  setEditingTitle(false);
                }
              }}
              className="h-7 text-sm px-1.5 py-0"
              disabled={isDisabled}
            />
          ) : subtask.description ? (
            <TooltipProvider delayDuration={400}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    className={cn(
                      "text-sm leading-snug cursor-text hover:text-foreground",
                      subtask.completed && "text-muted-foreground line-through"
                    )}
                    onClick={() => !isDisabled && setEditingTitle(true)}
                  >
                    {subtask.title}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" align="start" className="max-w-72 text-xs whitespace-pre-wrap">
                  {subtask.description}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            <span
              className={cn(
                "text-sm leading-snug cursor-text hover:text-foreground",
                subtask.completed && "text-muted-foreground line-through"
              )}
              onClick={() => !isDisabled && setEditingTitle(true)}
            >
              {subtask.title}
            </span>
          )}
        </div>
        {subtask.links.length > 0 && (
          <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground shrink-0">
            <Link2 className="h-3 w-3" />
            {subtask.links.length}
          </span>
        )}
        <Popover open={assigneePopoverOpen} onOpenChange={(o) => { setAssigneePopoverOpen(o); if (!o) setAssigneeSearch(""); }}>
          <PopoverTrigger asChild>
            <button
              disabled={isDisabled}
              className="flex items-center gap-1 h-8 px-2 rounded-md border border-input bg-background text-xs shrink-0 hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed min-w-[100px] max-w-[130px]"
            >
              {subtask.assignee ? (
                <>
                  <UserAvatar name={subtask.assignee.name} image={subtask.assignee.image} className="h-4 w-4 shrink-0" />
                  <span className="truncate">{subtask.assignee.name || subtask.assignee.email.split("@")[0]}</span>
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
                placeholder="Search..."
                value={assigneeSearch}
                onChange={(e) => setAssigneeSearch(e.target.value)}
                className="h-8 pl-7 text-sm"
              />
            </div>
            <div className="space-y-0.5 max-h-48 overflow-y-auto">
              <button
                onClick={() => { onAssigneeChange(subtask.id, null); setAssigneePopoverOpen(false); }}
                className="flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-sm hover:bg-accent text-muted-foreground"
              >
                <User className="h-4 w-4" />
                Unassigned
              </button>
              {projectMembers
                .filter((m) => {
                  const q = assigneeSearch.toLowerCase();
                  return (m.name ?? "").toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
                })
                .map((member) => (
                  <button
                    key={member.id}
                    onClick={() => { onAssigneeChange(subtask.id, member.id); setAssigneePopoverOpen(false); }}
                    className={cn(
                      "flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-sm hover:bg-accent",
                      subtask.assigneeId === member.id && "bg-accent"
                    )}
                  >
                    <UserAvatar name={member.name} image={member.image} className="h-5 w-5" />
                    <span className="truncate">{member.name || member.email}</span>
                    {subtask.assigneeId === member.id && <Check className="h-3.5 w-3.5 ml-auto shrink-0 text-primary" />}
                  </button>
                ))}
              {projectMembers.filter((m) => {
                const q = assigneeSearch.toLowerCase();
                return (m.name ?? "").toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
              }).length === 0 && assigneeSearch && (
                <p className="text-xs text-muted-foreground text-center py-2">No members found</p>
              )}
            </div>
          </PopoverContent>
        </Popover>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
          onClick={() => setExpanded((v) => !v)}
          disabled={isDisabled}
          title="Description & links"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
          onClick={() => onDelete(subtask.id)}
          disabled={isDisabled}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      {/* Expanded: description + links */}
      {expanded && (
        <div className="px-3 pb-3 pt-2 space-y-3 border-t bg-muted/20">
          <Textarea
            placeholder="Add a description..."
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            onBlur={() => {
              const val = desc.trim() || null;
              if (val !== subtask.description) onUpdateDesc(subtask.id, val);
            }}
            className="min-h-[56px] text-xs resize-none"
            disabled={isDisabled}
          />

          {/* Links section */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[10px] text-muted-foreground flex items-center gap-1">
                <Link2 className="h-3 w-3" /> Links
              </label>
              {!addingLink && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-5 text-[10px] px-1.5"
                  onClick={() => setAddingLink(true)}
                  disabled={isDisabled}
                >
                  <Plus className="h-3 w-3 mr-0.5" /> Add
                </Button>
              )}
            </div>
            {subtask.links.map((link) => (
              <LinkRow
                key={link.id}
                link={link}
                onSave={(id, url, title) => onSaveLink(subtask.id, id, url, title)}
                onRemove={(id) => onRemoveLink(subtask.id, id)}
                disabled={isDisabled}
              />
            ))}
            {addingLink && (
              <NewLinkRow
                onAdd={(url, title) => {
                  onAddLink(subtask.id, url, title);
                  setAddingLink(false);
                }}
                onCancel={() => setAddingLink(false)}
                disabled={isDisabled}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface SubtaskListProps {
  subtasks: SubtaskType[];
  taskId: string;
  projectMembers: ProjectMember[];
}

export function SubtaskList({
  subtasks: initialSubtasks,
  taskId,
  projectMembers,
}: SubtaskListProps) {
  const [subtasks, setSubtasks] = useState(initialSubtasks);
  const [newSubtask, setNewSubtask] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [pendingSubtaskIds, setPendingSubtaskIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSubtasks(initialSubtasks);
    setPendingSubtaskIds(new Set());
  }, [initialSubtasks]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const completedCount = subtasks.filter((s) => s.completed).length;
  const totalCount = subtasks.length;
  const progress = totalCount > 0 ? (completedCount / totalCount) * 100 : 0;

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      const oldIndex = subtasks.findIndex((s) => s.id === active.id);
      const newIndex = subtasks.findIndex((s) => s.id === over.id);
      const newSubtasks = arrayMove(subtasks, oldIndex, newIndex);
      setSubtasks(newSubtasks);
      startTransition(async () => {
        const subtaskIds = newSubtasks
          .map((s) => s.id)
          .filter((id) => !id.startsWith("temp-"));
        await reorderSubtasks(taskId, subtaskIds);
      });
    }
  };

  const handleAddSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubtask.trim()) return;

    const tempId = `temp-${Date.now()}`;
    const optimisticSubtask: SubtaskType = {
      id: tempId,
      title: newSubtask.trim(),
      description: null,
      completed: false,
      position: subtasks.length,
      taskId,
      assigneeId: null,
      assignee: null,
      links: [],
    };

    setSubtasks((prev) => [...prev, optimisticSubtask]);
    const titleToAdd = newSubtask;
    setNewSubtask("");
    setIsAdding(false);

    startTransition(async () => {
      const result = await createSubtask(taskId, titleToAdd);
      if (result.error) {
        setSubtasks((prev) => prev.filter((s) => s.id !== tempId));
      } else if (result.subtask) {
        setSubtasks((prev) =>
          prev.map((s) => (s.id === tempId ? result.subtask! : s))
        );
      }
    });
  };

  const handleToggle = (subtaskId: string) => {
    setSubtasks((prev) =>
      prev.map((s) => (s.id === subtaskId ? { ...s, completed: !s.completed } : s))
    );
    setPendingSubtaskIds((prev) => new Set(prev).add(subtaskId));
    startTransition(async () => {
      const result = await toggleSubtask(subtaskId);
      setPendingSubtaskIds((prev) => {
        const n = new Set(prev);
        n.delete(subtaskId);
        return n;
      });
      if (result.error) {
        setSubtasks((prev) =>
          prev.map((s) => (s.id === subtaskId ? { ...s, completed: !s.completed } : s))
        );
      }
    });
  };

  const handleDelete = (subtaskId: string) => {
    if (!confirm("Are you sure you want to delete this subtask?")) return;
    const subtaskToDelete = subtasks.find((s) => s.id === subtaskId);
    setSubtasks((prev) => prev.filter((s) => s.id !== subtaskId));
    setPendingSubtaskIds((prev) => new Set(prev).add(subtaskId));
    startTransition(async () => {
      const result = await deleteSubtask(subtaskId);
      setPendingSubtaskIds((prev) => {
        const n = new Set(prev);
        n.delete(subtaskId);
        return n;
      });
      if (result.error && subtaskToDelete) {
        setSubtasks((prev) =>
          [...prev, subtaskToDelete].sort((a, b) => a.position - b.position)
        );
      }
    });
  };

  const handleAssigneeChange = (subtaskId: string, assigneeId: string | null) => {
    const member = assigneeId ? projectMembers.find((m) => m.id === assigneeId) : null;
    setSubtasks((prev) =>
      prev.map((s) =>
        s.id === subtaskId
          ? {
              ...s,
              assigneeId,
              assignee: member
                ? { id: member.id, name: member.name, email: member.email, image: member.image }
                : null,
            }
          : s
      )
    );
    setPendingSubtaskIds((prev) => new Set(prev).add(subtaskId));
    startTransition(async () => {
      await updateSubtaskAssignee(subtaskId, assigneeId);
      setPendingSubtaskIds((prev) => {
        const n = new Set(prev);
        n.delete(subtaskId);
        return n;
      });
    });
  };

  const handleUpdateTitle = (subtaskId: string, title: string) => {
    setSubtasks((prev) =>
      prev.map((s) => (s.id === subtaskId ? { ...s, title } : s))
    );
    startTransition(async () => {
      await updateSubtaskTitle(subtaskId, title);
    });
  };

  const handleUpdateDesc = (subtaskId: string, description: string | null) => {
    setSubtasks((prev) =>
      prev.map((s) => (s.id === subtaskId ? { ...s, description } : s))
    );
    startTransition(async () => {
      await updateSubtask(subtaskId, { description });
    });
  };

  const handleAddLink = (subtaskId: string, url: string, title: string | null) => {
    startTransition(async () => {
      const result = await addSubtaskLink(subtaskId, url, title);
      if (result.success && result.link) {
        setSubtasks((prev) =>
          prev.map((s) =>
            s.id === subtaskId ? { ...s, links: [...s.links, result.link!] } : s
          )
        );
      }
    });
  };

  const handleSaveLink = (
    subtaskId: string,
    linkId: string,
    url: string,
    title: string | null
  ) => {
    setSubtasks((prev) =>
      prev.map((s) =>
        s.id === subtaskId
          ? { ...s, links: s.links.map((l) => (l.id === linkId ? { ...l, url, title } : l)) }
          : s
      )
    );
    startTransition(async () => {
      await updateSubtaskLink(linkId, url, title);
    });
  };

  const handleRemoveLink = (subtaskId: string, linkId: string) => {
    setSubtasks((prev) =>
      prev.map((s) =>
        s.id === subtaskId ? { ...s, links: s.links.filter((l) => l.id !== linkId) } : s
      )
    );
    startTransition(async () => {
      await removeSubtaskLink(linkId);
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-medium">
          Subtasks {totalCount > 0 && `(${completedCount}/${totalCount})`}
        </h4>
        {!isAdding && (
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => setIsAdding(true)}
            disabled={isPending}
            title="Add subtask"
          >
            <Plus className="h-4 w-4" />
          </Button>
        )}
      </div>

      {totalCount > 0 && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full bg-primary transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={subtasks.map((s) => s.id)}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-1.5">
            {subtasks.map((subtask) => (
              <SortableSubtaskItem
                key={subtask.id}
                subtask={subtask}
                onToggle={handleToggle}
                onDelete={handleDelete}
                onUpdateTitle={handleUpdateTitle}
                onAssigneeChange={handleAssigneeChange}
                onUpdateDesc={handleUpdateDesc}
                onAddLink={handleAddLink}
                onSaveLink={handleSaveLink}
                onRemoveLink={handleRemoveLink}
                isPending={isPending}
                pendingSubtaskIds={pendingSubtaskIds}
                projectMembers={projectMembers}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      {isAdding && (
        <form onSubmit={handleAddSubtask} className="flex items-center gap-2">
          <Input
            autoFocus
            placeholder="Subtask title..."
            value={newSubtask}
            onChange={(e) => setNewSubtask(e.target.value)}
            disabled={isPending}
          />
          <Button type="submit" size="sm" disabled={isPending || !newSubtask.trim()}>
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Add"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setIsAdding(false);
              setNewSubtask("");
            }}
            disabled={isPending}
          >
            Cancel
          </Button>
        </form>
      )}
    </div>
  );
}
