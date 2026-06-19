"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { Bell, AlertTriangle, Clock, X, AlarmClock, AtSign, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useNotificationStore } from "@/stores/notification-store";
import {
  markAsRead,
  dismissNotification,
  snoozeNotification,
} from "@/actions/notifications";
import { NotificationWithTask, SNOOZE_OPTIONS } from "@/types/notifications";

interface NotificationItemProps {
  notification: NotificationWithTask;
  onClose: () => void;
}

export function NotificationItem({ notification, onClose }: NotificationItemProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const { markAsRead: markAsReadLocal, dismissNotification: dismissLocal, snoozeNotification: snoozeLocal } =
    useNotificationStore();

  // Whether clicking the row navigates anywhere. Older approval notifications
  // (created before linkUrl existed) and plain informational ones have no
  // target — render them without a pointer cursor so the click isn't "dead".
  const hasTarget = !!(notification.linkUrl || notification.task);

  const handleClick = () => {
    if (!notification.isRead) {
      startTransition(async () => {
        await markAsRead(notification.id);
        markAsReadLocal(notification.id);
      });
    }

    // Navigate to the most specific target available:
    //  1. linkUrl  — precomputed deep link (e.g. an approvals board + item)
    //  2. task     — the task's subproject deep link, which opens the task
    //                modal directly (not just the project root)
    if (notification.linkUrl) {
      onClose();
      router.push(notification.linkUrl);
    } else if (notification.task) {
      onClose();
      const { projectId, subprojectId, id } = notification.task;
      router.push(`/projects/${projectId}/${subprojectId}?taskId=${id}`);
    }
  };

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    startTransition(async () => {
      await dismissNotification(notification.id);
      dismissLocal(notification.id);
    });
  };

  const handleSnooze = (minutes: number) => {
    const until = new Date(Date.now() + minutes * 60 * 1000);
    startTransition(async () => {
      await snoozeNotification(notification.id, minutes);
      snoozeLocal(notification.id, until);
    });
  };

  const getIcon = () => {
    if (notification.linkUrl?.includes("tab=approvals")) {
      return <CheckCircle2 className="h-5 w-5 text-primary" />;
    }
    switch (notification.type) {
      case "OVERDUE":
        return <AlertTriangle className="h-5 w-5 text-destructive" />;
      case "DUE_SOON":
        return <Clock className="h-5 w-5 text-amber-500" />;
      case "RECURRING":
        return <AlarmClock className="h-5 w-5 text-primary" />;
      case "MENTION":
        return <AtSign className="h-5 w-5 text-blue-500" />;
      default:
        return <Bell className="h-5 w-5 text-muted-foreground" />;
    }
  };

  const getBgClass = () => {
    if (!notification.isRead) {
      if (notification.type === "OVERDUE") {
        return "bg-destructive/5 hover:bg-destructive/10";
      }
      return "bg-primary/5 hover:bg-primary/10";
    }
    return "hover:bg-muted/50";
  };

  return (
    <div
      className={`flex gap-3 p-3 transition-colors ${hasTarget ? "cursor-pointer" : "cursor-default"} ${getBgClass()} ${
        isPending ? "opacity-50" : ""
      }`}
      onClick={handleClick}
    >
      <div className="flex-shrink-0 mt-0.5">{getIcon()}</div>

      <div className="flex-1 min-w-0">
        <p className={`text-sm ${!notification.isRead ? "font-medium" : ""}`}>
          {notification.title}
        </p>
        <p className="text-sm text-muted-foreground truncate">
          {notification.message}
        </p>
        {notification.task && (
          <p className="text-xs text-muted-foreground mt-1">
            {notification.task.project.name}
          </p>
        )}
        <p className="text-xs text-muted-foreground mt-1">
          {formatDistanceToNow(new Date(notification.createdAt), { addSuffix: true })}
        </p>
      </div>

      <div className="flex-shrink-0 flex items-start gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
            <Button variant="ghost" size="icon" className="h-7 w-7">
              <AlarmClock className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {SNOOZE_OPTIONS.map((option) => (
              <DropdownMenuItem
                key={option.value}
                onClick={(e) => {
                  e.stopPropagation();
                  handleSnooze(option.value);
                }}
              >
                {option.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={handleDismiss}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
