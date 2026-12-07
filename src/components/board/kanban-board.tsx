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
import { teamBoardActions, type BoardActions } from "./board-actions";
import { BoardColumn } from "./board-column";
import { TaskCard } from "./task-card";
import { AddColumnButton } from "./add-column-button";
import { AddColumnInline } from "./column-edit-menu";
import { useState } from "react";

interface KanbanBoardProps {
  initialColumns: ColumnWithTasks[];
  projectId: string;
  subprojectId: string;
  readOnly?: boolean;
  actions?: BoardActions;
}

export function KanbanBoard({ initialColumns, projectId, subprojectId, readOnly = false, actions = teamBoardActions }: KanbanBoardProps) {
  const { columns, setColumns, moveTaskOptimistic } = useBoardStore();
  const [activeTask, setActiveTask] = useState<TaskWithDetails | null>(null);
  const [activeColumn, setActiveColumn] = useState<ColumnWithTasks | null>(null);
  // Track the source column at drag-start so handleDragEnd always knows where
  // the task originated, even after optimistic state updates from handleDragOver.
  const [dragSourceColumnId, setDragSourceColumnId] = useState<string | null>(null);

  useEffect(() => {
    setColumns(initialColumns);
  }, [initialColumns, setColumns]);

  // Empty sensors disable drag-and-drop for read-only viewers (CLIENT).
  // We always call useSensors with the same shape so hook order stays stable.
  const activeSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    })
  );
  const inactiveSensors = useSensors();
  const sensors = readOnly ? inactiveSensors : activeSensors;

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
      // Capture source column before any optimistic updates change the store state
      const sourceCol = columns.find((col) =>
        col.tasks.some((t) => t.id === (active.id as string))
      );
      setDragSourceColumnId(sourceCol?.id ?? null);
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
    const sourceColumnId = dragSourceColumnId;
    setDragSourceColumnId(null);

    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    const activeData = active.data.current;

    // Handle column reordering
    if (activeData?.type === "column") {
      if (activeId === overId) return;
      const columnEdit = readOnly ? undefined : actions.columnEdit;
      if (!actions.columns && !columnEdit) return;

      const activeColumnIndex = columns.findIndex((col) => col.id === activeId);
      const overColumnIndex = columns.findIndex((col) => col.id === overId);

      if (activeColumnIndex !== -1 && overColumnIndex !== -1) {
        // Optimistically update UI
        const newColumns = arrayMove(columns, activeColumnIndex, overColumnIndex);
        setColumns(newColumns);

        // Persist to server
        if (actions.columns) await actions.columns.reorder(projectId, subprojectId, activeId, overColumnIndex);
        else await columnEdit?.reorder(newColumns.map((col) => col.id));
      }
      return;
    }

    // Handle task movement
    // Use the current store state to find the target column (post-optimistic-update).
    // Use dragSourceColumnId (captured at drag-start) to know where the task came from.
    const overColumn = columns.find((col) => col.id === overId) || findColumnByTaskId(overId);
    if (!overColumn) return;

    // Find task's current position in the target column (after optimistic move)
    const taskIndexInTarget = overColumn.tasks.findIndex((t) => t.id === activeId);
    let newPosition: number;

    const isCrossColumn = sourceColumnId !== null && sourceColumnId !== overColumn.id;

    if (isCrossColumn) {
      // Cross-column move: task is already in overColumn via optimistic update
      newPosition = taskIndexInTarget === -1 ? overColumn.tasks.length : taskIndexInTarget;
    } else {
      // Same-column reorder
      if (activeId === overId) return; // dropped on itself, no change
      const overTaskIndex = overColumn.tasks.findIndex((t) => t.id === overId);
      newPosition = overTaskIndex === -1 ? overColumn.tasks.length - 1 : overTaskIndex;
    }

    await actions.moveTask(activeId, overColumn.id, newPosition);
  };

  const columnIds = columns.map((col) => col.id);

  return (
    <DndContext
      id="kanban-board"
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={columnIds} strategy={horizontalListSortingStrategy}>
        <div className="flex flex-col gap-4 p-3 pb-4 md:flex-row md:h-full md:p-6 md:pb-4">
          {columns.map((column) => (
            <BoardColumn key={column.id} column={column} projectId={projectId} subprojectId={subprojectId} readOnly={readOnly} actions={actions} columnOrder={columnIds} />
          ))}
          {!readOnly && actions.columns && <AddColumnButton projectId={projectId} subprojectId={subprojectId} />}
          {!readOnly && !actions.columns && actions.columnEdit && (
            <AddColumnInline onCreate={actions.columnEdit.create} className="w-full shrink-0 self-start md:w-[280px]" />
          )}
        </div>
      </SortableContext>

      <DragOverlay>
        {activeTask && <TaskCard task={activeTask} actions={actions} />}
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
