"use client";

import { useMemo, useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ColumnWithTasks, TaskWithDetails } from "@/types";
import { Priority } from "@prisma/client";
import { TaskCard } from "./task-card";
import { AddTaskForm } from "./add-task-form";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useFilterStore, taskMatchesFilters } from "@/stores/filter-store";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ArrowDownUp, Check, CheckCircle2, GripVertical, MoreVertical, Plus, Trash2 } from "lucide-react";
import { teamBoardActions, type BoardActions } from "./board-actions";
import { ColumnEditMenu } from "./column-edit-menu";
import { toast } from "sonner";

type SortOption =
  | "default"
  | "priority-desc"
  | "priority-asc"
  | "due-asc"
  | "due-desc"
  | "created-desc"
  | "created-asc"
  | "title-asc"
  | "title-desc";

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "default", label: "Default (Position)" },
  { value: "created-desc", label: "Date Added (Newest)" },
  { value: "created-asc", label: "Date Added (Oldest)" },
  { value: "priority-desc", label: "Priority (High to Low)" },
  { value: "priority-asc", label: "Priority (Low to High)" },
  { value: "due-asc", label: "Due Date (Earliest)" },
  { value: "due-desc", label: "Due Date (Latest)" },
  { value: "title-asc", label: "Title (A - Z)" },
  { value: "title-desc", label: "Title (Z - A)" },
];

const PRIORITY_ORDER: Record<Priority, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
  URGENT: 3,
};

function sortTasks(tasks: TaskWithDetails[], sort: SortOption): TaskWithDetails[] {
  if (sort === "default") return tasks;
  return [...tasks].sort((a, b) => {
    switch (sort) {
      case "priority-desc":
        return PRIORITY_ORDER[b.priority] - PRIORITY_ORDER[a.priority];
      case "priority-asc":
        return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
      case "due-asc": {
        if (!a.dueDate && !b.dueDate) return 0;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
      }
      case "due-desc": {
        if (!a.dueDate && !b.dueDate) return 0;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime();
      }
      case "created-desc":
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      case "created-asc":
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      case "title-asc":
        return a.title.localeCompare(b.title);
      case "title-desc":
        return b.title.localeCompare(a.title);
      default:
        return 0;
    }
  });
}

interface BoardColumnProps {
  column: ColumnWithTasks;
  projectId: string;
  subprojectId: string;
  readOnly?: boolean;
  actions?: BoardActions;
  /** Column ids in board order (for `actions.columnEdit`'s Move left/right). */
  columnOrder?: string[];
}

export function BoardColumn({ column, projectId, subprojectId, readOnly = false, actions = teamBoardActions, columnOrder }: BoardColumnProps) {
  const columnActions = actions.columns;
  // The simple column menu (agency portal) shows only when the team column menu doesn't.
  const columnEdit = !columnActions && !readOnly ? actions.columnEdit : undefined;
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>("default");
  const [isAddingTask, setIsAddingTask] = useState(false);

  const {
    attributes,
    listeners,
    setNodeRef: setSortableNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: column.id,
    data: {
      type: "column",
      column,
    },
  });

  const { setNodeRef: setDroppableNodeRef, isOver } = useDroppable({
    id: column.id,
    data: {
      type: "column",
      column,
    },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const { searchQuery, priorities, assigneeIds, departmentIds, dueDateFilter } = useFilterStore();

  const handleDelete = async () => {
    if (!columnActions) return;
    setIsDeleting(true);
    const result = await columnActions.remove(column.id);

    if (result.error) {
      toast.error(result.error);
      setIsDeleting(false);
      setShowDeleteDialog(false);
    } else {
      toast.success("Column deleted successfully");
      setShowDeleteDialog(false);
    }
  };

  const handleToggleDone = async () => {
    if (!columnActions) return;
    const next = !column.isDone;
    const result = await columnActions.setDone(column.id, next);
    if (result.error) {
      toast.error(result.error);
    } else {
      toast.success(next ? "Marked as done column" : "No longer a done column");
    }
  };

  const filteredAndSortedTasks = useMemo(() => {
    const filtered = column.tasks.filter((task) =>
      taskMatchesFilters(task, {
        searchQuery,
        priorities,
        assigneeIds,
        departmentIds,
        dueDateFilter,
      })
    );
    return sortTasks(filtered, sortBy);
  }, [column.tasks, searchQuery, priorities, assigneeIds, departmentIds, dueDateFilter, sortBy]);

  const taskIds = filteredAndSortedTasks.map((task) => task.id);
  const hasActiveFilters = searchQuery || priorities.length > 0 || assigneeIds.length > 0 || departmentIds.length > 0 || dueDateFilter !== "all";

  return (
    <div
      ref={setSortableNodeRef}
      style={style}
      className={`kanban-column ${isOver ? "ring-2 ring-primary ring-offset-2" : ""} ${
        isDragging ? "opacity-50" : ""
      }`}
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {!readOnly && (columnActions || columnEdit) && (
            <button
              {...attributes}
              {...listeners}
              className="cursor-grab active:cursor-grabbing touch-none"
            >
              <GripVertical className="h-4 w-4 text-muted-foreground hover:text-foreground" />
            </button>
          )}
          <div
            className="h-3 w-3 rounded-full"
            style={{ backgroundColor: column.color }}
          />
          <h3 className="font-semibold">{column.name}</h3>
          {column.isDone && (
            <span title="Done column" aria-label="Done column">
              <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
            </span>
          )}
          <span className="text-sm text-muted-foreground">
            {hasActiveFilters ? (
              <>({filteredAndSortedTasks.length}/{column.tasks.length})</>
            ) : (
              <>({column.tasks.length})</>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {!readOnly && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="h-6 w-6"
              title="Add task"
              onClick={() => setIsAddingTask(true)}
            >
              <Plus className="h-4 w-4" />
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className={`h-6 w-6 ${sortBy !== "default" ? "text-primary" : ""}`}
                title="Sort tasks"
              >
                <ArrowDownUp className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Sort by</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {SORT_OPTIONS.map((option) => (
                <DropdownMenuItem
                  key={option.value}
                  onClick={() => setSortBy(option.value)}
                >
                  {sortBy === option.value ? (
                    <Check className="mr-2 h-4 w-4" />
                  ) : (
                    <span className="mr-2 w-4" />
                  )}
                  {option.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {!readOnly && columnActions && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="h-6 w-6" aria-label="Column menu">
                  <MoreVertical className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={handleToggleDone}>
                  <CheckCircle2
                    className={`mr-2 h-4 w-4 ${column.isDone ? "text-primary" : "text-muted-foreground"}`}
                  />
                  {column.isDone ? "Unmark as done column" : "Mark as done column"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => setShowDeleteDialog(true)}
                  className="text-destructive focus:text-destructive"
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete Column
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {columnEdit && (
            <ColumnEditMenu
              column={{
                id: column.id,
                name: column.name,
                color: column.color,
                isDone: column.isDone,
                taskCount: column.tasks.length,
              }}
              order={columnOrder ?? [column.id]}
              edit={columnEdit}
            />
          )}
        </div>
      </div>

      {columnActions && <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Column</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete the &quot;{column.name}&quot; column?
              {column.tasks.length > 0 && (
                <span className="block mt-2 text-destructive font-medium">
                  This column has {column.tasks.length} task(s). You must move or delete all tasks before deleting this column.
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={isDeleting || column.tasks.length > 0}
              className="bg-destructive hover:bg-destructive/90"
            >
              {isDeleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>}

      {isAddingTask && (
        <AddTaskForm
          projectId={projectId}
          subprojectId={subprojectId}
          columnId={column.id}
          actions={actions}
          onClose={() => setIsAddingTask(false)}
        />
      )}

      <ScrollArea className="md:flex-1 md:min-h-0">
        <div ref={setDroppableNodeRef} className="min-h-[60px] md:min-h-[200px] space-y-2 pb-2">
          <SortableContext items={taskIds} strategy={verticalListSortingStrategy}>
            {filteredAndSortedTasks.map((task) => (
              <TaskCard key={task.id} task={task} actions={actions} />
            ))}
          </SortableContext>
          {hasActiveFilters && filteredAndSortedTasks.length === 0 && (
            <div className="flex items-center justify-center h-20 text-sm text-muted-foreground">
              No matching tasks
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
