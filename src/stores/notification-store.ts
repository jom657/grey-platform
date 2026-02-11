import { create } from "zustand";
import { NotificationWithTask } from "@/types/notifications";

interface NotificationState {
  notifications: NotificationWithTask[];
  unreadCount: number;
  isOpen: boolean;
  isLoading: boolean;
  lastChecked: Date | null;

  setNotifications: (notifications: NotificationWithTask[]) => void;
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

  setNotifications: (notifications) =>
    set({
      notifications,
      unreadCount: notifications.filter((n) => !n.isRead && !n.isDismissed).length,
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
      const newNotifications = state.notifications.map((n) =>
        n.id === notificationId ? { ...n, isRead: true } : n
      );
      return {
        notifications: newNotifications,
        unreadCount: newNotifications.filter((n) => !n.isRead && !n.isDismissed).length,
      };
    }),

  markAllAsRead: () =>
    set((state) => ({
      notifications: state.notifications.map((n) => ({ ...n, isRead: true })),
      unreadCount: 0,
    })),

  dismissNotification: (notificationId) =>
    set((state) => {
      const newNotifications = state.notifications.map((n) =>
        n.id === notificationId ? { ...n, isDismissed: true } : n
      );
      return {
        notifications: newNotifications,
        unreadCount: newNotifications.filter((n) => !n.isRead && !n.isDismissed).length,
      };
    }),

  snoozeNotification: (notificationId, until) =>
    set((state) => {
      const newNotifications = state.notifications.map((n) =>
        n.id === notificationId
          ? { ...n, snoozedUntil: until, isDismissed: true }
          : n
      );
      return {
        notifications: newNotifications,
        unreadCount: newNotifications.filter((n) => !n.isRead && !n.isDismissed).length,
      };
    }),

  setIsOpen: (isOpen) => set({ isOpen }),
  setIsLoading: (isLoading) => set({ isLoading }),
  setLastChecked: (date) => set({ lastChecked: date }),
}));
