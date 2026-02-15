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
import { SubtaskType } from "@/types";
import { createSubtask, toggleSubtask, deleteSubtask, reorderSubtasks, updateSubtaskAssignee } from "@/actions/subtasks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Plus, Trash2, Loader2, GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";

interface ProjectMember {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
}

interface SubtaskItemProps {
  subtask: SubtaskType;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onAssigneeChange: (id: string, assigneeId: string | null) => void;
  isPending: boolean;
  pendingSubtaskIds: Set<string>;
  projectMembers: ProjectMember[];
}

function SortableSubtaskItem({
  subtask,
  onToggle,
  onDelete,
  onAssigneeChange,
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

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const isTemp = subtask.id.startsWith("temp-");
  const isDisabled = isTemp || pendingSubtaskIds.has(subtask.id);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-center gap-2 rounded-md border p-2 bg-background transition-all duration-200 overflow-hidden",
        isDragging && "opacity-50 shadow-lg scale-105 z-50",
        isTemp && "opacity-70"
      )}
    >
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
      <span
        className={cn(
          "flex-1 min-w-0 text-sm leading-snug break-all transition-all duration-200",
          subtask.completed && "text-muted-foreground line-through"
        )}
        title={subtask.title}
      >
        {subtask.title}
      </span>
      <Select
        value={subtask.assigneeId || "unassigned"}
        onValueChange={(value) => onAssigneeChange(subtask.id, value === "unassigned" ? null : value)}
        disabled={isDisabled}
      >
        <SelectTrigger className="w-[120px] h-8 text-xs shrink-0">
          <SelectValue>
            {subtask.assignee ? (
              <div className="flex items-center gap-1">
                <UserAvatar name={subtask.assignee.name} image={subtask.assignee.image} className="h-4 w-4" />
                <span className="truncate">{subtask.assignee.name || subtask.assignee.email.split('@')[0]}</span>
              </div>
            ) : (
              <span className="text-muted-foreground">Assign</span>
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="unassigned">
            <span className="text-muted-foreground">Unassigned</span>
          </SelectItem>
          {projectMembers.map((member) => (
            <SelectItem key={member.id} value={member.id}>
              <div className="flex items-center gap-2">
                <UserAvatar name={member.name} image={member.image} className="h-5 w-5" />
                <span>{member.name || member.email}</span>
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
  );
}

interface SubtaskListProps {
  subtasks: SubtaskType[];
  taskId: string;
  projectMembers: ProjectMember[];
}

export function SubtaskList({ subtasks: initialSubtasks, taskId, projectMembers }: SubtaskListProps) {
  const [subtasks, setSubtasks] = useState(initialSubtasks);
  const [newSubtask, setNewSubtask] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [pendingSubtaskIds, setPendingSubtaskIds] = useState<Set<string>>(new Set());

  // Sync state when initialSubtasks prop changes (e.g., when modal reopens)
  useEffect(() => {
    setSubtasks(initialSubtasks);
    setPendingSubtaskIds(new Set());
  }, [initialSubtasks]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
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

      // Save to server
      startTransition(async () => {
        const subtaskIds = newSubtasks.map((s) => s.id).filter((id) => !id.startsWith("temp-"));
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
      completed: false,
      position: subtasks.length,
      taskId,
      assigneeId: null,
      assignee: null,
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
        // Replace temp subtask with real one so controls are enabled
        setSubtasks((prev) =>
          prev.map((s) => (s.id === tempId ? result.subtask! : s))
        );
      }
    });
  };

  const handleToggle = (subtaskId: string) => {
    setSubtasks((prev) =>
      prev.map((s) =>
        s.id === subtaskId ? { ...s, completed: !s.completed } : s
      )
    );
    setPendingSubtaskIds((prev) => new Set(prev).add(subtaskId));

    startTransition(async () => {
      const result = await toggleSubtask(subtaskId);
      setPendingSubtaskIds((prev) => {
        const next = new Set(prev);
        next.delete(subtaskId);
        return next;
      });
      if (result.error) {
        setSubtasks((prev) =>
          prev.map((s) =>
            s.id === subtaskId ? { ...s, completed: !s.completed } : s
          )
        );
      }
    });
  };

  const handleDelete = (subtaskId: string) => {
    const subtaskToDelete = subtasks.find((s) => s.id === subtaskId);

    setSubtasks((prev) => prev.filter((s) => s.id !== subtaskId));
    setPendingSubtaskIds((prev) => new Set(prev).add(subtaskId));

    startTransition(async () => {
      const result = await deleteSubtask(subtaskId);
      setPendingSubtaskIds((prev) => {
        const next = new Set(prev);
        next.delete(subtaskId);
        return next;
      });
      if (result.error && subtaskToDelete) {
        setSubtasks((prev) => [...prev, subtaskToDelete].sort((a, b) => a.position - b.position));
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
              assignee: member ? { id: member.id, name: member.name, email: member.email, image: member.image } : null
            }
          : s
      )
    );
    setPendingSubtaskIds((prev) => new Set(prev).add(subtaskId));

    startTransition(async () => {
      const result = await updateSubtaskAssignee(subtaskId, assigneeId);
      setPendingSubtaskIds((prev) => {
        const next = new Set(prev);
        next.delete(subtaskId);
        return next;
      });
      if (result.error) {
        // Rollback - refetch would be better but for now just log
        console.error(result.error);
      }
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
            size="sm"
            onClick={() => setIsAdding(true)}
            disabled={isPending}
          >
            <Plus className="mr-1 h-4 w-4" />
            Add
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
                onAssigneeChange={handleAssigneeChange}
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
