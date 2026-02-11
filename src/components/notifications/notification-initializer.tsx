"use client";

import { useEffect, useCallback } from "react";
import { useNotificationStore } from "@/stores/notification-store";
import { getNotifications } from "@/actions/notifications";

export function NotificationInitializer() {
  const { setNotifications, setLastChecked, addNotification } = useNotificationStore();

  const checkForNewNotifications = useCallback(async () => {
    try {
      // Trigger the check endpoint to process due reminders and overdue tasks
      const response = await fetch("/api/notifications/check", {
        method: "POST",
      });

      if (response.ok) {
        const data = await response.json();

        // Add any newly created notifications to the store
        if (data.notifications && data.notifications.length > 0) {
          for (const notification of data.notifications) {
            addNotification(notification);
          }
        }
      }

      // Refresh the full notification list
      const notifications = await getNotifications();
      setNotifications(notifications);
      setLastChecked(new Date());
    } catch (error) {
      console.error("Error checking notifications:", error);
    }
  }, [setNotifications, setLastChecked, addNotification]);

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
