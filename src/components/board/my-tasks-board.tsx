"use client";

import { useState, useEffect, useCallback } from "react";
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
import { moveMyTaskToColumn } from "@/actions/tasks";
import { MyTaskCard } from "./my-task-card";
import { useBoardStore } from "@/stores/board-store";
import { Badge } from "@/components/ui/badge";
import { Priority } from "@prisma/client";
import { toast } from "sonner";

// ---- Types ----

interface MyTaskWithProject {
  id: string;
  title: string;
  description: string | null;
  position: number;
  priority: Priority;
  dueDate: Date | null;
  columnId: string;
  projectId: string;
  assigneeId: string | null;
  creatorId: string;
  createdAt: Date;
  updatedAt: Date;
  project: { id: string; name: string };
  column: { id: string; name: string; color: string };
  assignee: { id: string; name: string | null; email: string; image: string | null } | null;
  creator: { id: string; name: string | null; email: string; image: string | null };
  subtasks: { id: string; title: string; completed: boolean; position: number; taskId: string; assigneeId: string | null }[];
  comments: { id: string; content: string; taskId: string; authorId: string; createdAt: Date; updatedAt: Date; author: { id: string; name: string | null; email: string; image: string | null } }[];
}

interface MyTasksColumn {
  id: string; // column name used as virtual ID
  name: string;
  color: string;
  tasks: MyTaskWithProject[];
}

interface MyTasksBoardProps {
  initialColumns: MyTasksColumn[];
}

// ---- Column component ----

function MyTasksColumn({ column }: { column: MyTasksColumn }) {
  const taskIds = column.tasks.map((t) => t.id);

  const { setNodeRef } = useSortable({
    id: column.id,
    data: { type: "column", column },
    disabled: true, // columns are NOT draggable in My Tasks
  });

  return (
    <div
      ref={setNodeRef}
      className="kanban-column flex-shrink-0"
      style={{ width: 300 }}
    >
      {/* Column header */}
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div
            className="h-3 w-3 rounded-full"
            style={{ backgroundColor: column.color }}
          />
          <h3 className="font-semibold">{column.name}</h3>
          <Badge variant="secondary" className="text-xs">
            {column.tasks.length}
          </Badge>
        </div>
      </div>

      {/* Tasks */}
      <SortableContext items={taskIds} strategy={verticalListSortingStrategy}>
        <div className="space-y-2 min-h-[60px]">
          {column.tasks.map((task) => (
            <MyTaskCard key={task.id} task={task} />
          ))}
        </div>
      </SortableContext>
    </div>
  );
}

// ---- Default columns always shown ----

const DEFAULT_COLUMNS: MyTasksColumn[] = [
  { id: "To Do", name: "To Do", color: "#6B7280", tasks: [] },
  { id: "In Progress", name: "In Progress", color: "#3B82F6", tasks: [] },
  { id: "Done", name: "Done", color: "#22C55E", tasks: [] },
];

function mergeWithDefaults(serverColumns: MyTasksColumn[]): MyTasksColumn[] {
  // Start with defaults; replace or append with server columns (preserve server order for extras)
  const result: MyTasksColumn[] = DEFAULT_COLUMNS.map((def) => {
    const found = serverColumns.find((c) => c.name === def.name);
    return found ?? def;
  });
  // Append any server columns not in the defaults
  for (const col of serverColumns) {
    if (!DEFAULT_COLUMNS.some((d) => d.name === col.name)) {
      result.push(col);
    }
  }
  return result;
}

// ---- Main board ----

export function MyTasksBoard({ initialColumns }: MyTasksBoardProps) {
  const [columns, setColumns] = useState<MyTasksColumn[]>(() =>
    mergeWithDefaults(initialColumns)
  );
  const [activeTask, setActiveTask] = useState<MyTaskWithProject | null>(null);
  // Capture source column at drag-start before optimistic updates change local state
  const [dragSourceColumnId, setDragSourceColumnId] = useState<string | null>(null);

  useEffect(() => {
    setColumns(mergeWithDefaults(initialColumns));
  }, [initialColumns]);

  // Keep board store columns empty (My Tasks doesn't use project board store)
  const setBoardColumns = useBoardStore((s) => s.setColumns);
  useEffect(() => {
    setBoardColumns([]);
  }, [setBoardColumns]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const findColumnByTaskId = useCallback(
    (taskId: string) =>
      columns.find((col) => col.tasks.some((t) => t.id === taskId)),
    [columns]
  );

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current;
    if (data?.type === "task") {
      setActiveTask(data.task);
      // Capture source column before optimistic updates can change local state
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

    if (!isCrossColumn && activeId === overId) return; // same column, dropped on itself

    const newPosition = targetCol.tasks.findIndex((t) => t.id === activeId);
    const position = newPosition === -1 ? targetCol.tasks.length : newPosition;

    const result = await moveMyTaskToColumn(activeId, targetCol.name, position);
    if (result.error) {
      toast.error(result.error);
      // Revert to server state
      setColumns(mergeWithDefaults(initialColumns));
    }
  };

  const columnIds = columns.map((c) => c.id);

  return (
    <DndContext
      id="my-tasks-board"
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={columnIds} strategy={horizontalListSortingStrategy}>
        <div className="flex gap-4 overflow-x-auto p-6 pb-4">
          {columns.map((column) => (
            <MyTasksColumn key={column.id} column={column} />
          ))}
        </div>
      </SortableContext>

      <DragOverlay>
        {activeTask && <MyTaskCard task={activeTask} />}
      </DragOverlay>
    </DndContext>
  );
}
