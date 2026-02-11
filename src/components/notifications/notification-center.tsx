"use client";

import { useEffect, useTransition } from "react";
import { Bell, CheckCheck, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useNotificationStore } from "@/stores/notification-store";
import { getNotifications, markAllAsRead } from "@/actions/notifications";
import { NotificationBadge } from "./notification-badge";
import { NotificationList } from "./notification-list";

interface NotificationCenterProps {
  onOpenSettings?: () => void;
}

export function NotificationCenter({ onOpenSettings }: NotificationCenterProps) {
  const {
    isOpen,
    setIsOpen,
    setNotifications,
    setIsLoading,
    markAllAsRead: markAllAsReadLocal,
    unreadCount,
  } = useNotificationStore();
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    const fetchNotifications = async () => {
      setIsLoading(true);
      const notifications = await getNotifications();
      setNotifications(notifications);
      setIsLoading(false);
    };

    fetchNotifications();

    // Poll for new notifications every minute
    const interval = setInterval(async () => {
      const notifications = await getNotifications();
      setNotifications(notifications);
    }, 60000);

    return () => clearInterval(interval);
  }, [setNotifications, setIsLoading]);

  const handleMarkAllAsRead = () => {
    startTransition(async () => {
      await markAllAsRead();
      markAllAsReadLocal();
    });
  };

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative">
          <Bell className="h-5 w-5" />
          <NotificationBadge />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h3 className="font-semibold">Notifications</h3>
          <div className="flex items-center gap-1">
            {unreadCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleMarkAllAsRead}
                disabled={isPending}
                className="h-8 px-2 text-xs"
              >
                <CheckCheck className="h-4 w-4 mr-1" />
                Mark all read
              </Button>
            )}
            {onOpenSettings && (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => {
                  setIsOpen(false);
                  onOpenSettings();
                }}
              >
                <Settings className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        <NotificationList onClose={() => setIsOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
