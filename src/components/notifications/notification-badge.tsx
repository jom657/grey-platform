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

  // Softer + smaller badge: 16px circle (was 20), 9px text (was 10),
  // slightly desaturated rose tone (was full destructive red), inner
  // shadow ring to soften the edge against any background. Reads as a
  // status indicator rather than an alert siren.
  return (
    <span
      className={`absolute -top-0.5 -right-0.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-rose-500/95 px-1 text-[9px] font-semibold leading-none text-white ring-1 ring-background ${className}`}
    >
      {unreadCount > 9 ? "9+" : unreadCount}
    </span>
  );
}
