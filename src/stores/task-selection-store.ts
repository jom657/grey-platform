import { create } from "zustand";

interface TaskSelectionState {
  selectedIds: Set<string>;
  isSelected: (taskId: string) => boolean;
  toggle: (taskId: string) => void;
  add: (taskId: string) => void;
  remove: (taskId: string) => void;
  clear: () => void;
  count: () => number;
}

/**
 * Global multi-select store for tasks.
 *
 * Lives outside the board store so selection state survives kanban
 * re-renders, modal open/close, and column moves. Used by the floating
 * action bar to enable bulk operations (move, delete, etc.) across
 * tasks selected anywhere in the dashboard.
 */
export const useTaskSelectionStore = create<TaskSelectionState>((set, get) => ({
  selectedIds: new Set<string>(),

  isSelected: (taskId) => get().selectedIds.has(taskId),

  toggle: (taskId) => {
    const next = new Set(get().selectedIds);
    if (next.has(taskId)) next.delete(taskId);
    else next.add(taskId);
    set({ selectedIds: next });
  },

  add: (taskId) => {
    if (get().selectedIds.has(taskId)) return;
    const next = new Set(get().selectedIds);
    next.add(taskId);
    set({ selectedIds: next });
  },

  remove: (taskId) => {
    if (!get().selectedIds.has(taskId)) return;
    const next = new Set(get().selectedIds);
    next.delete(taskId);
    set({ selectedIds: next });
  },

  clear: () => set({ selectedIds: new Set<string>() }),

  count: () => get().selectedIds.size,
}));
