"use client";

import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import Link from "next/link";
import { getAllProjectsChatUnreadCounts } from "@/actions/chat";
import { useChatNotificationStore } from "@/stores/chat-notification-store";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export function ChatNotificationCenter() {
  const { unreadByProject, totalUnread, setUnreadByProject } =
    useChatNotificationStore();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const fetchUnread = async () => {
      const data = await getAllProjectsChatUnreadCounts();
      setUnreadByProject(data);
    };
    fetchUnread();
    const interval = setInterval(fetchUnread, 60_000);
    return () => clearInterval(interval);
  }, [setUnreadByProject]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative h-8 w-8">
          <Mail className="h-4 w-4" />
          {totalUnread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold">
              {totalUnread > 9 ? "9+" : totalUnread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="end">
        <div className="flex items-center px-3 py-2.5 border-b">
          <h3 className="font-semibold text-sm">Messages</h3>
        </div>
        <div className="max-h-64 overflow-y-auto">
          {unreadByProject.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-6 text-center">
              <Mail className="h-8 w-8 text-muted-foreground/40 mb-2" />
              <p className="text-sm text-muted-foreground">No unread messages</p>
            </div>
          ) : (
            unreadByProject.map((entry) => (
              <Link
                key={entry.projectId}
                href={`/projects/${entry.projectId}`}
                onClick={() => setOpen(false)}
                className="flex items-center justify-between px-3 py-2.5 hover:bg-muted/50 transition-colors border-b last:border-0"
              >
                <span className="text-sm font-medium truncate flex-1">
                  {entry.projectName}
                </span>
                <span className="ml-2 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-semibold px-1.5">
                  {entry.unreadCount}
                </span>
              </Link>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
