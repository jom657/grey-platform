import { create } from "zustand";

export type ProjectUnreadEntry = {
  projectId: string;
  projectName: string;
  unreadCount: number;
};

interface ChatNotificationState {
  unreadByProject: ProjectUnreadEntry[];
  totalUnread: number;
  isOpen: boolean;

  setUnreadByProject: (data: ProjectUnreadEntry[]) => void;
  clearProjectUnread: (projectId: string) => void;
  setIsOpen: (open: boolean) => void;
}

export const useChatNotificationStore = create<ChatNotificationState>((set) => ({
  unreadByProject: [],
  totalUnread: 0,
  isOpen: false,

  setUnreadByProject: (data) =>
    set({
      unreadByProject: data,
      totalUnread: data.reduce((sum, p) => sum + p.unreadCount, 0),
    }),

  clearProjectUnread: (projectId) =>
    set((state) => {
      const updated = state.unreadByProject
        .map((p) => (p.projectId === projectId ? { ...p, unreadCount: 0 } : p))
        .filter((p) => p.unreadCount > 0);
      return {
        unreadByProject: updated,
        totalUnread: updated.reduce((sum, p) => sum + p.unreadCount, 0),
      };
    }),

  setIsOpen: (open) => set({ isOpen: open }),
}));
