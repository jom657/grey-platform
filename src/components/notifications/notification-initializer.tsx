"use client";

import { useEffect, useCallback } from "react";
import { useNotificationStore } from "@/stores/notification-store";
import type { NotificationWithTask } from "@/types/notifications";

// JSON turns Dates into strings; the store and components expect Dates.
type NotificationJson = Omit<NotificationWithTask, "createdAt" | "snoozedUntil"> & {
  createdAt: string;
  snoozedUntil: string | null;
};

export function NotificationInitializer() {
  const { setNotifications, setLastChecked } = useNotificationStore();

  const checkForNewNotifications = useCallback(async () => {
    try {
      // A cheap read: the unread count and the newest notices. Overdue notices and
      // reminders are created by the scheduled job on the server, not by this poll.
      const response = await fetch("/api/notifications/check", { cache: "no-store" });
      if (!response.ok) return;

      const data = (await response.json()) as { unread: number; latest: NotificationJson[] };
      setNotifications(
        data.latest.map((n) => ({
          ...n,
          createdAt: new Date(n.createdAt),
          snoozedUntil: n.snoozedUntil ? new Date(n.snoozedUntil) : null,
        })),
        data.unread,
      );
      setLastChecked(new Date());
    } catch (error) {
      console.error("Error checking notifications:", error);
    }
  }, [setNotifications, setLastChecked]);

  useEffect(() => {
    // Check immediately on mount
    checkForNewNotifications();

    // Set up interval to check every 5 minutes
    const interval = setInterval(checkForNewNotifications, 5 * 60 * 1000);

    return () => clearInterval(interval);
  }, [checkForNewNotifications]);

  // This component doesn't render anything
  return null;
}
