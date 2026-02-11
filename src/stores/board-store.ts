import { create } from "zustand";
import { ColumnWithTasks, TaskWithDetails } from "@/types";

interface BoardState {
  columns: ColumnWithTasks[];
  selectedTaskId: string | null;
  isTaskModalOpen: boolean;
  setColumns: (columns: ColumnWithTasks[]) => void;
  moveTaskOptimistic: (
    taskId: string,
    sourceColumnId: string,
    targetColumnId: string,
    newPosition: number
  ) => void;
  addTaskOptimistic: (columnId: string, task: TaskWithDetails) => void;
  updateTaskOptimistic: (taskId: string, updates: Partial<TaskWithDetails>) => void;
  deleteTaskOptimistic: (taskId: string, columnId: string) => void;
  openTaskModal: (taskId: string) => void;
  closeTaskModal: () => void;
}

export const useBoardStore = create<BoardState>((set) => ({
  columns: [],
  selectedTaskId: null,
  isTaskModalOpen: false,

  setColumns: (columns) => set({ columns }),

  moveTaskOptimistic: (taskId, sourceColumnId, targetColumnId, newPosition) =>
    set((state) => {
      const newColumns = state.columns.map((col) => ({
        ...col,
        tasks: [...col.tasks],
      }));

      const sourceColumn = newColumns.find((c) => c.id === sourceColumnId);
      const targetColumn = newColumns.find((c) => c.id === targetColumnId);

      if (!sourceColumn || !targetColumn) return state;

      const taskIndex = sourceColumn.tasks.findIndex((t) => t.id === taskId);
      if (taskIndex === -1) return state;

      const [task] = sourceColumn.tasks.splice(taskIndex, 1);
      task.columnId = targetColumnId;
      task.position = newPosition;

      targetColumn.tasks.splice(newPosition, 0, task);

      targetColumn.tasks.forEach((t, index) => {
        t.position = index;
      });

      if (sourceColumnId !== targetColumnId) {
        sourceColumn.tasks.forEach((t, index) => {
          t.position = index;
        });
      }

      return { columns: newColumns };
    }),

  addTaskOptimistic: (columnId, task) =>
    set((state) => {
      const newColumns = state.columns.map((col) => {
        if (col.id === columnId) {
          return {
            ...col,
            tasks: [...col.tasks, task],
          };
        }
        return col;
      });
      return { columns: newColumns };
    }),

  updateTaskOptimistic: (taskId, updates) =>
    set((state) => {
      const newColumns = state.columns.map((col) => ({
        ...col,
        tasks: col.tasks.map((task) =>
          task.id === taskId ? { ...task, ...updates } : task
        ),
      }));
      return { columns: newColumns };
    }),

  deleteTaskOptimistic: (taskId, columnId) =>
    set((state) => {
      const newColumns = state.columns.map((col) => {
        if (col.id === columnId) {
          return {
            ...col,
            tasks: col.tasks.filter((t) => t.id !== taskId),
          };
        }
        return col;
      });
      return { columns: newColumns };
    }),

  openTaskModal: (taskId) => set({ selectedTaskId: taskId, isTaskModalOpen: true }),
  closeTaskModal: () => set({ selectedTaskId: null, isTaskModalOpen: false }),
}));
