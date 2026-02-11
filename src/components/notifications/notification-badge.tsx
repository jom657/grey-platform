"use client";

import { useNotificationStore } from "@/stores/notification-store";

interface NotificationBadgeProps {
  className?: string;
}

export function NotificationBadge({ className }: NotificationBadgeProps) {
  const unreadCount = useNotificationStore((state) => state.unreadCount);

  if (unreadCount === 0) {
    return null;
  }

  return (
    <span
      className={`absolute -top-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-[10px] font-medium text-destructive-foreground ${className}`}
    >
      {unreadCount > 9 ? "9+" : unreadCount}
    </span>
  );
}
