import { create } from "zustand";
import { NotificationWithTask } from "@/types/notifications";

interface NotificationState {
  notifications: NotificationWithTask[];
  unreadCount: number;
  isOpen: boolean;
  isLoading: boolean;
  lastChecked: Date | null;

  // `unreadCount` is the server's total when the list is only the newest page of it.
  setNotifications: (notifications: NotificationWithTask[], unreadCount?: number) => void;
  addNotification: (notification: NotificationWithTask) => void;
  markAsRead: (notificationId: string) => void;
  markAllAsRead: () => void;
  dismissNotification: (notificationId: string) => void;
  snoozeNotification: (notificationId: string, until: Date) => void;
  setIsOpen: (isOpen: boolean) => void;
  setIsLoading: (isLoading: boolean) => void;
  setLastChecked: (date: Date) => void;
}

export const useNotificationStore = create<NotificationState>((set) => ({
  notifications: [],
  unreadCount: 0,
  isOpen: false,
  isLoading: false,
  lastChecked: null,

  setNotifications: (notifications, unreadCount) =>
    set({
      notifications,
      unreadCount: unreadCount ?? notifications.filter((n) => !n.isRead && !n.isDismissed).length,
    }),

  addNotification: (notification) =>
    set((state) => {
      const exists = state.notifications.some((n) => n.id === notification.id);
      if (exists) return state;

      const newNotifications = [notification, ...state.notifications];
      return {
        notifications: newNotifications,
        unreadCount: newNotifications.filter((n) => !n.isRead && !n.isDismissed).length,
      };
    }),

  markAsRead: (notificationId) =>
    set((state) => {
      const was = state.notifications.find((n) => n.id === notificationId);
      const newNotifications = state.notifications.map((n) =>
        n.id === notificationId ? { ...n, isRead: true } : n
      );
      return {
        notifications: newNotifications,
        unreadCount: Math.max(0, state.unreadCount - (was && !was.isRead && !was.isDismissed ? 1 : 0)),
      };
    }),

  markAllAsRead: () =>
    set((state) => ({
      notifications: state.notifications.map((n) => ({ ...n, isRead: true })),
      unreadCount: 0,
    })),

  dismissNotification: (notificationId) =>
    set((state) => {
      const was = state.notifications.find((n) => n.id === notificationId);
      const newNotifications = state.notifications.map((n) =>
        n.id === notificationId ? { ...n, isDismissed: true } : n
      );
      return {
        notifications: newNotifications,
        unreadCount: Math.max(0, state.unreadCount - (was && !was.isRead && !was.isDismissed ? 1 : 0)),
      };
    }),

  snoozeNotification: (notificationId, until) =>
    set((state) => {
      const was = state.notifications.find((n) => n.id === notificationId);
      const newNotifications = state.notifications.map((n) =>
        n.id === notificationId
          ? { ...n, snoozedUntil: until, isDismissed: true }
          : n
      );
      return {
        notifications: newNotifications,
        unreadCount: Math.max(0, state.unreadCount - (was && !was.isRead && !was.isDismissed ? 1 : 0)),
      };
    }),

  setIsOpen: (isOpen) => set({ isOpen }),
  setIsLoading: (isLoading) => set({ isLoading }),
  setLastChecked: (date) => set({ lastChecked: date }),
}));
