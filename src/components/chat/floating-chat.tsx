"use client";

import { useState } from "react";
import { MessageSquare, X, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { ProjectChatPanel } from "./project-chat-panel";
import { MessageEntry, markChatAsRead } from "@/actions/chat";
import { useChatNotificationStore } from "@/stores/chat-notification-store";
import { useIsMobile } from "@/hooks/use-is-mobile";

interface ProjectMember {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
}

interface FloatingChatProps {
  projectId: string;
  projectMembers: ProjectMember[];
  initialMessages: MessageEntry[];
  initialUnreadCount: number;
  currentUserId: string;
  currentUserRole?: string;
  hasDriveFolder?: boolean;
}

export function FloatingChat({
  projectId,
  projectMembers,
  initialMessages,
  initialUnreadCount,
  currentUserId,
  currentUserRole,
  hasDriveFolder,
}: FloatingChatProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const clearProjectUnread = useChatNotificationStore((s) => s.clearProjectUnread);
  const isMobile = useIsMobile();

  const handleOpen = async () => {
    setIsOpen(true);
    setUnreadCount(0);
    await markChatAsRead(projectId);
    clearProjectUnread(projectId);
  };

  const handleClose = () => setIsOpen(false);

  const chatPanel = (
    <ProjectChatPanel
      projectId={projectId}
      projectMembers={projectMembers}
      initialMessages={initialMessages}
      currentUserId={currentUserId}
      currentUserRole={currentUserRole}
      hasDriveFolder={hasDriveFolder}
    />
  );

  const chatHeader = (onClose: () => void) => (
    <div className="flex items-center justify-between px-4 py-3 border-b bg-gradient-to-r from-primary/10 to-transparent flex-shrink-0">
      <div className="flex items-center gap-2.5">
        <div className="h-8 w-8 rounded-full bg-primary/15 flex items-center justify-center flex-shrink-0">
          <MessageSquare className="h-4 w-4 text-primary" />
        </div>
        <div>
          <p className="font-semibold text-sm leading-tight">Team Chat</p>
          <p className="text-[11px] text-muted-foreground flex items-center gap-1 leading-tight mt-0.5">
            <Users className="h-2.5 w-2.5" />
            {projectMembers.length} member{projectMembers.length !== 1 ? "s" : ""}
          </p>
        </div>
      </div>
      <Button variant="ghost" size="icon" className="h-7 w-7 rounded-full hover:bg-muted/60" onClick={onClose}>
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );

  return (
    <div className="fixed bottom-6 right-6 z-50 flex flex-col items-end gap-3">
      {/* Mobile: fullscreen Sheet from bottom */}
      {isMobile && (
        <Sheet open={isOpen} onOpenChange={(open) => { if (!open) handleClose(); }}>
          <SheetContent side="bottom" className="h-[90dvh] p-0 flex flex-col rounded-t-2xl">
            <SheetTitle className="sr-only">Team Chat</SheetTitle>
            {chatHeader(handleClose)}
            <div className="flex-1 min-h-0">{chatPanel}</div>
          </SheetContent>
        </Sheet>
      )}

      {/* Desktop: floating popup */}
      {!isMobile && isOpen && (
        <div className="w-[26rem] h-[34rem] rounded-2xl border bg-card shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom-4 duration-200">
          {chatHeader(handleClose)}
          <div className="flex-1 min-h-0">{chatPanel}</div>
        </div>
      )}

      {/* Floating trigger button */}
      <button
        type="button"
        onClick={isOpen ? handleClose : handleOpen}
        className={cn(
          "relative flex items-center justify-center h-13 w-13 rounded-full shadow-lg transition-all duration-200",
          "bg-primary text-primary-foreground hover:bg-primary/90 hover:shadow-xl hover:scale-105 active:scale-95",
          isOpen && "shadow-xl scale-95"
        )}
        title={isOpen ? "Close chat" : "Open team chat"}
      >
        <MessageSquare className="h-5 w-5" />
        {unreadCount > 0 && !isOpen && (
          <span className="absolute -top-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold ring-2 ring-card">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>
    </div>
  );
}
