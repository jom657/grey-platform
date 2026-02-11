"use client";

import { useMemo } from "react";
import { useDroppable } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { ColumnWithTasks } from "@/types";
import { TaskCard } from "./task-card";
import { AddTaskForm } from "./add-task-form";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useFilterStore, taskMatchesFilters } from "@/stores/filter-store";

interface BoardColumnProps {
  column: ColumnWithTasks;
  projectId: string;
}

export function BoardColumn({ column, projectId }: BoardColumnProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: column.id,
    data: {
      type: "column",
      column,
    },
  });

  const { searchQuery, priorities, assigneeIds, dueDateFilter } = useFilterStore();

  const filteredTasks = useMemo(() => {
    return column.tasks.filter((task) =>
      taskMatchesFilters(task, {
        searchQuery,
        priorities,
        assigneeIds,
        dueDateFilter,
      })
    );
  }, [column.tasks, searchQuery, priorities, assigneeIds, dueDateFilter]);

  const taskIds = filteredTasks.map((task) => task.id);
  const hasActiveFilters = searchQuery || priorities.length > 0 || assigneeIds.length > 0 || dueDateFilter !== "all";

  return (
    <div
      className={`kanban-column ${isOver ? "ring-2 ring-primary ring-offset-2" : ""}`}
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div
            className="h-3 w-3 rounded-full"
            style={{ backgroundColor: column.color }}
          />
          <h3 className="font-semibold">{column.name}</h3>
          <span className="text-sm text-muted-foreground">
            {hasActiveFilters ? (
              <>({filteredTasks.length}/{column.tasks.length})</>
            ) : (
              <>({column.tasks.length})</>
            )}
          </span>
        </div>
      </div>

      <ScrollArea className="h-[calc(100vh-320px)]">
        <div ref={setNodeRef} className="min-h-[200px] space-y-2 pb-2">
          <SortableContext items={taskIds} strategy={verticalListSortingStrategy}>
            {filteredTasks.map((task) => (
              <TaskCard key={task.id} task={task} />
            ))}
          </SortableContext>
          {hasActiveFilters && filteredTasks.length === 0 && (
            <div className="flex items-center justify-center h-20 text-sm text-muted-foreground">
              No matching tasks
            </div>
          )}
        </div>
      </ScrollArea>

      <div className="mt-2 pt-2 border-t">
        <AddTaskForm projectId={projectId} columnId={column.id} />
      </div>
    </div>
  );
}
