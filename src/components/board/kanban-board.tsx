"use client";

import { useEffect, useCallback } from "react";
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
import { arrayMove, SortableContext, horizontalListSortingStrategy } from "@dnd-kit/sortable";
import { ColumnWithTasks, TaskWithDetails } from "@/types";
import { useBoardStore } from "@/stores/board-store";
import { moveTask } from "@/actions/tasks";
import { reorderColumns } from "@/actions/columns";
import { BoardColumn } from "./board-column";
import { TaskCard } from "./task-card";
import { AddColumnButton } from "./add-column-button";
import { useState } from "react";

interface KanbanBoardProps {
  initialColumns: ColumnWithTasks[];
  projectId: string;
}

export function KanbanBoard({ initialColumns, projectId }: KanbanBoardProps) {
  const { columns, setColumns, moveTaskOptimistic } = useBoardStore();
  const [activeTask, setActiveTask] = useState<TaskWithDetails | null>(null);
  const [activeColumn, setActiveColumn] = useState<ColumnWithTasks | null>(null);

  useEffect(() => {
    setColumns(initialColumns);
  }, [initialColumns, setColumns]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    })
  );

  const findColumnByTaskId = useCallback(
    (taskId: string) => {
      return columns.find((col) => col.tasks.some((task) => task.id === taskId));
    },
    [columns]
  );

  const handleDragStart = (event: DragStartEvent) => {
    const { active } = event;
    const activeData = active.data.current;

    if (activeData?.type === "task") {
      setActiveTask(activeData.task);
    } else if (activeData?.type === "column") {
      setActiveColumn(activeData.column);
    }
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;

    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    const activeColumn = findColumnByTaskId(activeId);
    const overColumn = columns.find((col) => col.id === overId) || findColumnByTaskId(overId);

    if (!activeColumn || !overColumn || activeColumn.id === overColumn.id) return;

    const activeTaskIndex = activeColumn.tasks.findIndex((t) => t.id === activeId);
    if (activeTaskIndex === -1) return;

    const overTaskIndex = overColumn.tasks.findIndex((t) => t.id === overId);
    const newPosition = overTaskIndex === -1 ? overColumn.tasks.length : overTaskIndex;

    moveTaskOptimistic(activeId, activeColumn.id, overColumn.id, newPosition);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveTask(null);
    setActiveColumn(null);

    const { active, over } = event;

    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    if (activeId === overId) return;

    const activeData = active.data.current;

    // Handle column reordering
    if (activeData?.type === "column") {
      const activeColumnIndex = columns.findIndex((col) => col.id === activeId);
      const overColumnIndex = columns.findIndex((col) => col.id === overId);

      if (activeColumnIndex !== -1 && overColumnIndex !== -1) {
        // Optimistically update UI
        const newColumns = arrayMove(columns, activeColumnIndex, overColumnIndex);
        setColumns(newColumns);

        // Persist to server
        await reorderColumns(projectId, activeId, overColumnIndex);
      }
      return;
    }

    // Handle task movement
    const taskColumn = findColumnByTaskId(activeId);
    if (!taskColumn) return;

    const overColumn = columns.find((col) => col.id === overId) || findColumnByTaskId(overId);
    if (!overColumn) return;

    const activeTaskIndex = taskColumn.tasks.findIndex((t) => t.id === activeId);
    const overTaskIndex = overColumn.tasks.findIndex((t) => t.id === overId);

    let newPosition: number;

    if (taskColumn.id === overColumn.id) {
      if (overTaskIndex === -1) {
        newPosition = activeTaskIndex;
      } else {
        newPosition = overTaskIndex;
      }
    } else {
      newPosition = overTaskIndex === -1 ? overColumn.tasks.length : overTaskIndex;
    }

    await moveTask(activeId, overColumn.id, newPosition);
  };

  const columnIds = columns.map((col) => col.id);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={columnIds} strategy={horizontalListSortingStrategy}>
        <div className="flex gap-4 overflow-x-auto p-6 pb-4">
          {columns.map((column) => (
            <BoardColumn key={column.id} column={column} projectId={projectId} />
          ))}
          <AddColumnButton projectId={projectId} />
        </div>
      </SortableContext>

      <DragOverlay>
        {activeTask && <TaskCard task={activeTask} />}
        {activeColumn && (
          <div className="kanban-column opacity-50">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: activeColumn.color }}
                />
                <h3 className="font-semibold">{activeColumn.name}</h3>
              </div>
            </div>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
