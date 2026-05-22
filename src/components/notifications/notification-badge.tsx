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

  // Softer + smaller badge: 14px circle, 7.5px text, slightly
  // desaturated rose tone (was full destructive red), inner shadow
  // ring to soften the edge against any background. Reads as a
  // status indicator rather than an alert siren.
  return (
    <span
      className={`absolute -top-0.5 -right-0.5 flex h-3.5 min-w-[0.875rem] items-center justify-center rounded-full bg-rose-500/95 px-0.5 text-[7.5px] font-semibold leading-none text-white ring-1 ring-background ${className}`}
    >
      {unreadCount > 9 ? "9+" : unreadCount}
    </span>
  );
}
