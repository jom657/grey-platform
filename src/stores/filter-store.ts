import { create } from "zustand";
import { Priority } from "@prisma/client";

export type DueDateFilter = "all" | "overdue" | "today" | "this_week" | "no_date";

interface FilterState {
  searchQuery: string;
  priorities: Priority[];
  assigneeIds: string[];
  departmentIds: string[];
  dueDateFilter: DueDateFilter;

  setSearchQuery: (query: string) => void;
  setPriorities: (priorities: Priority[]) => void;
  togglePriority: (priority: Priority) => void;
  setAssigneeIds: (ids: string[]) => void;
  toggleAssignee: (id: string) => void;
  setDepartmentIds: (ids: string[]) => void;
  toggleDepartment: (id: string) => void;
  setDueDateFilter: (filter: DueDateFilter) => void;
  clearFilters: () => void;
  hasActiveFilters: () => boolean;
}

export const useFilterStore = create<FilterState>((set, get) => ({
  searchQuery: "",
  priorities: [],
  assigneeIds: [],
  departmentIds: [],
  dueDateFilter: "all",

  setSearchQuery: (query) => set({ searchQuery: query }),

  setPriorities: (priorities) => set({ priorities }),

  togglePriority: (priority) =>
    set((state) => ({
      priorities: state.priorities.includes(priority)
        ? state.priorities.filter((p) => p !== priority)
        : [...state.priorities, priority],
    })),

  setAssigneeIds: (ids) => set({ assigneeIds: ids }),

  toggleAssignee: (id) =>
    set((state) => ({
      assigneeIds: state.assigneeIds.includes(id)
        ? state.assigneeIds.filter((a) => a !== id)
        : [...state.assigneeIds, id],
    })),

  setDepartmentIds: (ids) => set({ departmentIds: ids }),

  toggleDepartment: (id) =>
    set((state) => ({
      departmentIds: state.departmentIds.includes(id)
        ? state.departmentIds.filter((d) => d !== id)
        : [...state.departmentIds, id],
    })),

  setDueDateFilter: (filter) => set({ dueDateFilter: filter }),

  clearFilters: () =>
    set({
      searchQuery: "",
      priorities: [],
      assigneeIds: [],
      departmentIds: [],
      dueDateFilter: "all",
    }),

  hasActiveFilters: () => {
    const state = get();
    return (
      state.searchQuery !== "" ||
      state.priorities.length > 0 ||
      state.assigneeIds.length > 0 ||
      state.departmentIds.length > 0 ||
      state.dueDateFilter !== "all"
    );
  },
}));

// Helper function to check if a task matches the current filters
export function taskMatchesFilters(
  task: {
    title: string;
    description: string | null;
    priority: Priority;
    assignees: { id: string }[];
    departments: { id: string }[];
    dueDate: Date | null;
  },
  filters: {
    searchQuery: string;
    priorities: Priority[];
    assigneeIds: string[];
    departmentIds: string[];
    dueDateFilter: DueDateFilter;
  }
): boolean {
  // Search query filter
  if (filters.searchQuery) {
    const query = filters.searchQuery.toLowerCase();
    const titleMatch = task.title.toLowerCase().includes(query);
    const descMatch = task.description?.toLowerCase().includes(query) ?? false;
    if (!titleMatch && !descMatch) return false;
  }

  // Priority filter
  if (filters.priorities.length > 0) {
    if (!filters.priorities.includes(task.priority)) return false;
  }

  // Assignee filter
  if (filters.assigneeIds.length > 0) {
    if (!task.assignees.some((a) => filters.assigneeIds.includes(a.id))) return false;
  }

  // Department filter
  if (filters.departmentIds.length > 0) {
    if (!task.departments.some((d) => filters.departmentIds.includes(d.id))) return false;
  }

  // Due date filter
  if (filters.dueDateFilter !== "all") {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfToday = new Date(today.getTime() + 24 * 60 * 60 * 1000 - 1);
    const endOfWeek = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000 - 1);

    switch (filters.dueDateFilter) {
      case "no_date":
        if (task.dueDate !== null) return false;
        break;
      case "overdue":
        if (!task.dueDate || new Date(task.dueDate) >= today) return false;
        break;
      case "today": {
        if (!task.dueDate) return false;
        const dueDate = new Date(task.dueDate);
        if (dueDate < today || dueDate > endOfToday) return false;
        break;
      }
      case "this_week": {
        if (!task.dueDate) return false;
        const weekDueDate = new Date(task.dueDate);
        if (weekDueDate < today || weekDueDate > endOfWeek) return false;
        break;
      }
    }
  }

  return true;
}
