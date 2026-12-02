"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import {
  DndContext,
  DragEndEvent,
  DragOverEvent,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
  closestCorners,
  DragOverlay,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  horizontalListSortingStrategy,
} from "@dnd-kit/sortable";
import { getMyTasks, moveMyTaskToColumn } from "@/actions/tasks";
import { appendToColumns, DONE_GROUP_ID, groupMyTasks } from "@/lib/tasks/my-tasks-group";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { MyTaskCard } from "./my-task-card";
import { MyTasksFilterBar, type MyTasksSortOption } from "./my-tasks-filter-bar";
import { useBoardStore } from "@/stores/board-store";
import { Badge } from "@/components/ui/badge";
import { Priority } from "@prisma/client";
import { toast } from "sonner";

// ---- Types ----

export interface MyTaskWithProject {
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
  column: { id: string; name: string; color: string; position: number; isDone: boolean };
  subproject: { id: string; name: string } | null;
  assignees: { id: string; name: string | null; email: string; image: string | null }[];
  creator: { id: string; name: string | null; email: string; image: string | null };
  subtasks: { id: string; title: string; completed: boolean; position: number; taskId: string; assigneeId: string | null }[];
  _count: { comments: number };
}

export interface MyTasksColumn {
  id: string; // column name used as virtual ID
  name: string;
  color: string;
  tasks: MyTaskWithProject[];
}

interface MyTasksBoardProps {
  initialColumns: MyTasksColumn[];
  initialNextCursor?: string | null;
  initialTotal?: number;
  initialFilters?: {
    priorities?: Priority[];
    dueDateFilter?: "all" | "overdue" | "today" | "this_week" | "no_date";
    completionFilter?: "all" | "pending" | "completed";
  };
}

// ---- Column component ----

function MyTasksColumnComponent({ column }: { column: MyTasksColumn }) {
  const taskIds = column.tasks.map((t) => t.id);

  const { setNodeRef } = useSortable({
    id: column.id,
    data: { type: "column", column },
    disabled: true, // columns are NOT draggable in My Tasks
  });

  return (
    <div
      ref={setNodeRef}
      className="kanban-column flex-shrink-0 flex flex-col !h-auto md:!h-full !w-full md:!w-[280px] md:!min-h-0"
    >
      {/* Column header */}
      <div className="mb-2 flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <div
            className="h-3 w-3 rounded-full"
            style={{ backgroundColor: column.color }}
          />
          <h3 className="font-semibold text-sm">{column.name}</h3>
          <Badge variant="secondary" className="text-xs">
            {column.tasks.length}
          </Badge>
        </div>
      </div>

      {/* Scrollable tasks container */}
      <SortableContext items={taskIds} strategy={verticalListSortingStrategy}>
        <div className="space-y-1.5 min-h-[40px] md:flex-1 md:overflow-y-auto pr-1 [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-transparent hover:[&::-webkit-scrollbar-thumb]:bg-muted-foreground/25">
          {column.tasks.map((task) => (
            <MyTaskCard key={task.id} task={task} />
          ))}
        </div>
      </SortableContext>
    </div>
  );
}

// ---- Sorting ----

const PRIORITY_ORDER: Record<Priority, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
  URGENT: 3,
};

function sortMyTasks(tasks: MyTaskWithProject[], sort: MyTasksSortOption): MyTaskWithProject[] {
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

// ---- Default columns always shown ----

const DEFAULT_COLUMNS: MyTasksColumn[] = [
  { id: "To Do", name: "To Do", color: "#6B7280", tasks: [] },
  { id: "In Progress", name: "In Progress", color: "#3B82F6", tasks: [] },
  { id: DONE_GROUP_ID, name: "Done", color: "#22C55E", tasks: [] },
];

function mergeWithDefaults(serverColumns: MyTasksColumn[]): MyTasksColumn[] {
  const result: MyTasksColumn[] = DEFAULT_COLUMNS.map((def) => {
    const found = serverColumns.find((c) => c.id === def.id);
    return found ?? def;
  });
  for (const col of serverColumns) {
    if (!DEFAULT_COLUMNS.some((d) => d.id === col.id)) {
      result.push(col);
    }
  }
  return result;
}

// ---- Main board ----

export function MyTasksBoard({ initialColumns, initialNextCursor = null, initialTotal = 0, initialFilters }: MyTasksBoardProps) {
  const [columns, setColumns] = useState<MyTasksColumn[]>(() =>
    mergeWithDefaults(initialColumns)
  );
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [total, setTotal] = useState(initialTotal);
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeTask, setActiveTask] = useState<MyTaskWithProject | null>(null);
  const [dragSourceColumnId, setDragSourceColumnId] = useState<string | null>(null);

  // Filter state — seeded from URL params when navigating from dashboard
  const [searchQuery, setSearchQuery] = useState("");
  const [priorities, setPriorities] = useState<Priority[]>(initialFilters?.priorities ?? []);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [dueDateFilter, setDueDateFilter] = useState<"all" | "overdue" | "today" | "this_week" | "no_date">(initialFilters?.dueDateFilter ?? "all");
  const [completionFilter, setCompletionFilter] = useState<"all" | "pending" | "completed">(initialFilters?.completionFilter ?? "all");
  const [sortBy, setSortBy] = useState<MyTasksSortOption>("default");

  useEffect(() => {
    setColumns(mergeWithDefaults(initialColumns));
    setNextCursor(initialNextCursor);
    setTotal(initialTotal);
    setIncludeCompleted(false);
  }, [initialColumns, initialNextCursor, initialTotal]);

  async function loadMore() {
    if (!nextCursor || loading) return;
    setLoading(true);
    try {
      const r = await getMyTasks({ cursor: nextCursor, includeCompleted });
      setColumns((prev) => mergeWithDefaults(appendToColumns(prev, r.items as MyTaskWithProject[]) as MyTasksColumn[]));
      setNextCursor(r.nextCursor);
      setTotal(r.total);
    } catch {
      toast.error("Couldn't load more tasks");
    } finally {
      setLoading(false);
    }
  }

  async function toggleCompleted() {
    if (loading) return;
    setLoading(true);
    try {
      const next = !includeCompleted;
      const r = await getMyTasks({ includeCompleted: next });
      setColumns(mergeWithDefaults(groupMyTasks(r.items as MyTaskWithProject[]) as MyTasksColumn[]));
      setNextCursor(r.nextCursor);
      setTotal(r.total);
      setIncludeCompleted(next);
    } catch {
      toast.error("Couldn't load tasks");
    } finally {
      setLoading(false);
    }
  }

  // Keep board store columns empty (My Tasks doesn't use project board store)
  const setBoardColumns = useBoardStore((s) => s.setColumns);
  useEffect(() => {
    setBoardColumns([]);
  }, [setBoardColumns]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  // Apply filters + sort to columns
  const filteredColumns = useMemo(() => {
    const hasFilters = searchQuery || priorities.length > 0 || assigneeIds.length > 0 || dueDateFilter !== "all" || completionFilter !== "all";
    const base = !hasFilters ? columns : columns.map((col) => ({
      ...col,
      tasks: col.tasks.filter((task) => {
        // Search
        if (searchQuery) {
          const q = searchQuery.toLowerCase();
          const titleMatch = task.title.toLowerCase().includes(q);
          const descMatch = task.description?.toLowerCase().includes(q) ?? false;
          if (!titleMatch && !descMatch) return false;
        }

        // Priority
        if (priorities.length > 0 && !priorities.includes(task.priority)) return false;

        // Assignee
        if (assigneeIds.length > 0 && !task.assignees.some((a) => assigneeIds.includes(a.id))) return false;

        // Due date
        if (dueDateFilter !== "all") {
          const now = new Date();
          const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
          const endOfToday = new Date(today.getTime() + 24 * 60 * 60 * 1000 - 1);
          const endOfWeek = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000 - 1);

          switch (dueDateFilter) {
            case "no_date":
              if (task.dueDate !== null) return false;
              break;
            case "overdue":
              if (!task.dueDate || new Date(task.dueDate) >= today) return false;
              break;
            case "today":
              if (!task.dueDate) return false;
              const dueDate = new Date(task.dueDate);
              if (dueDate < today || dueDate > endOfToday) return false;
              break;
            case "this_week":
              if (!task.dueDate) return false;
              const weekDueDate = new Date(task.dueDate);
              if (weekDueDate < today || weekDueDate > endOfWeek) return false;
              break;
          }
        }

        // Completion filter
        if (completionFilter !== "all") {
          const total = task.subtasks?.length || 0;
          const done = task.subtasks?.filter((s) => s.completed).length || 0;
          const allDone = total > 0 && done === total;
          if (completionFilter === "completed" && !allDone) return false;
          if (completionFilter === "pending" && allDone) return false;
        }

        return true;
      }),
    }));

    if (sortBy === "default") return base;
    return base.map((col) => ({ ...col, tasks: sortMyTasks(col.tasks, sortBy) }));
  }, [columns, searchQuery, priorities, assigneeIds, dueDateFilter, completionFilter, sortBy]);

  const findColumnByTaskId = useCallback(
    (taskId: string) =>
      columns.find((col) => col.tasks.some((t) => t.id === taskId)),
    [columns]
  );

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current;
    if (data?.type === "task") {
      setActiveTask(data.task);
      const sourceCol = columns.find((col) =>
        col.tasks.some((t) => t.id === (event.active.id as string))
      );
      setDragSourceColumnId(sourceCol?.id ?? null);
    }
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    const sourceCol = findColumnByTaskId(activeId);
    const targetCol =
      columns.find((c) => c.id === overId) || findColumnByTaskId(overId);

    if (!sourceCol || !targetCol || sourceCol.id === targetCol.id) return;

    // Optimistic move between columns
    setColumns((prev) => {
      const sourceTasks = prev
        .find((c) => c.id === sourceCol.id)!
        .tasks.filter((t) => t.id !== activeId);

      const movingTask = prev
        .find((c) => c.id === sourceCol.id)!
        .tasks.find((t) => t.id === activeId)!;

      const targetTasks = prev.find((c) => c.id === targetCol.id)!.tasks;
      const overIndex = targetTasks.findIndex((t) => t.id === overId);
      const insertIndex = overIndex === -1 ? targetTasks.length : overIndex;

      return prev.map((col) => {
        if (col.id === sourceCol.id) return { ...col, tasks: sourceTasks };
        if (col.id === targetCol.id) {
          const newTasks = [...targetTasks];
          newTasks.splice(insertIndex, 0, movingTask);
          return { ...col, tasks: newTasks };
        }
        return col;
      });
    });
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveTask(null);

    const { active, over } = event;
    const sourceColumnId = dragSourceColumnId;
    setDragSourceColumnId(null);

    if (!over) return;

    const activeData = active.data.current;
    if (activeData?.type !== "task") return;

    const activeId = active.id as string;
    const overId = over.id as string;

    const targetCol =
      columns.find((c) => c.id === overId) || findColumnByTaskId(overId);
    if (!targetCol) return;

    const isCrossColumn = sourceColumnId !== null && sourceColumnId !== targetCol.id;

    if (!isCrossColumn && activeId === overId) return;

    const newPosition = targetCol.tasks.findIndex((t) => t.id === activeId);
    const position = newPosition === -1 ? targetCol.tasks.length : newPosition;

    const result = await moveMyTaskToColumn(activeId, targetCol.name, position, targetCol.id === DONE_GROUP_ID);
    if (result.error) {
      toast.error(result.error);
      setColumns(mergeWithDefaults(initialColumns));
    }
  };

  const columnIds = filteredColumns.map((c) => c.id);

  return (
    <div className="flex flex-col min-h-full md:h-full">
      {/* Filter bar */}
      <MyTasksFilterBar
        columns={columns}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        priorities={priorities}
        setPriorities={setPriorities}
        assigneeIds={assigneeIds}
        setAssigneeIds={setAssigneeIds}
        dueDateFilter={dueDateFilter}
        setDueDateFilter={setDueDateFilter}
        completionFilter={completionFilter}
        setCompletionFilter={setCompletionFilter}
        sortBy={sortBy}
        setSortBy={setSortBy}
      />

      <div className="flex items-center justify-between gap-2 px-3 pt-2 text-xs text-muted-foreground md:px-6">
        <span className="tabular-nums">
          {total} {includeCompleted ? "task" : "open task"}
          {total !== 1 ? "s" : ""}
        </span>
        <Button variant="outline" size="sm" onClick={toggleCompleted} disabled={loading}>
          {includeCompleted ? "Hide completed" : "Show completed"}
        </Button>
      </div>

      {/* Board */}
      <DndContext
        id="my-tasks-board"
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={columnIds} strategy={horizontalListSortingStrategy}>
          <div className="flex flex-col gap-4 p-3 pb-4 md:flex-row md:overflow-x-auto md:p-6 md:pb-4 md:flex-1 md:h-0 [&::-webkit-scrollbar]:h-1 [&::-webkit-scrollbar-track]:transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-transparent hover:[&::-webkit-scrollbar-thumb]:bg-muted-foreground/25">
            {filteredColumns.map((column) => (
              <MyTasksColumnComponent key={column.id} column={column} />
            ))}
          </div>
        </SortableContext>

        <DragOverlay>
          {activeTask && <MyTaskCard task={activeTask} />}
        </DragOverlay>
      </DndContext>

      {nextCursor && (
        <div className="flex justify-center border-t border-border bg-card p-3">
          <Button variant="outline" size="sm" onClick={loadMore} disabled={loading}>
            {loading && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
            Load more
          </Button>
        </div>
      )}
    </div>
  );
}
