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
import { arrayMove } from "@dnd-kit/sortable";
import { ColumnWithTasks, TaskWithDetails } from "@/types";
import { useBoardStore } from "@/stores/board-store";
import { moveTask } from "@/actions/tasks";
import { BoardColumn } from "./board-column";
import { TaskCard } from "./task-card";
import { useState } from "react";

interface KanbanBoardProps {
  initialColumns: ColumnWithTasks[];
  projectId: string;
}

export function KanbanBoard({ initialColumns, projectId }: KanbanBoardProps) {
  const { columns, setColumns, moveTaskOptimistic } = useBoardStore();
  const [activeTask, setActiveTask] = useState<TaskWithDetails | null>(null);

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

    const { active, over } = event;

    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    if (activeId === overId) return;

    const activeColumn = findColumnByTaskId(activeId);
    if (!activeColumn) return;

    const overColumn = columns.find((col) => col.id === overId) || findColumnByTaskId(overId);
    if (!overColumn) return;

    const activeTaskIndex = activeColumn.tasks.findIndex((t) => t.id === activeId);
    const overTaskIndex = overColumn.tasks.findIndex((t) => t.id === overId);

    let newPosition: number;

    if (activeColumn.id === overColumn.id) {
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

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <div className="flex gap-4 overflow-x-auto p-6 pb-4">
        {columns.map((column) => (
          <BoardColumn key={column.id} column={column} projectId={projectId} />
        ))}
      </div>

      <DragOverlay>
        {activeTask && <TaskCard task={activeTask} />}
      </DragOverlay>
    </DndContext>
  );
}
