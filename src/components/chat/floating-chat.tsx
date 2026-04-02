"use client";

import { useState } from "react";
import { MessageSquare, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { ProjectChatPanel } from "./project-chat-panel";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore — WhatsappChatPanel created in Task 10
import { WhatsappChatPanel } from "./whatsapp-chat-panel";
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
  const [activeTab, setActiveTab] = useState<"team" | "whatsapp">("team");
  const clearProjectUnread = useChatNotificationStore((s) => s.clearProjectUnread);
  const isMobile = useIsMobile();

  const handleOpen = async () => {
    setIsOpen(true);
    setUnreadCount(0);
    await markChatAsRead(projectId);
    clearProjectUnread(projectId);
  };

  const handleClose = () => setIsOpen(false);

  const chatHeader = (onClose: () => void) => (
    <div className="flex flex-col border-b flex-shrink-0">
      {/* Top row: icon + title + close */}
      <div className="flex items-center justify-between px-4 py-2 bg-gradient-to-r from-primary/10 to-transparent">
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-full bg-primary/15 flex items-center justify-center flex-shrink-0">
            <MessageSquare className="h-3.5 w-3.5 text-primary" />
          </div>
          <p className="font-semibold text-sm leading-tight">Chat</p>
        </div>
        <Button variant="ghost" size="icon" className="h-7 w-7 rounded-full hover:bg-muted/60" onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      {/* Tab switcher row */}
      <div className="flex gap-0 px-2 pb-0">
        <button
          onClick={() => setActiveTab("team")}
          className={cn(
            "px-3 py-1.5 text-xs font-medium rounded-t-md transition-colors",
            activeTab === "team"
              ? "bg-primary/10 text-primary border-b-2 border-primary"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          💬 Team
        </button>
        <button
          onClick={() => setActiveTab("whatsapp")}
          className={cn(
            "px-3 py-1.5 text-xs font-medium rounded-t-md transition-colors",
            activeTab === "whatsapp"
              ? "bg-green-500/10 text-green-600 dark:text-green-400 border-b-2 border-green-500"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          📱 WhatsApp
        </button>
      </div>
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
            <div className="flex-1 min-h-0">
              {activeTab === "team" ? (
                <ProjectChatPanel
                  projectId={projectId}
                  projectMembers={projectMembers}
                  initialMessages={initialMessages}
                  currentUserId={currentUserId}
                  currentUserRole={currentUserRole}
                  hasDriveFolder={hasDriveFolder}
                />
              ) : (
                <WhatsappChatPanel projectId={projectId} />
              )}
            </div>
          </SheetContent>
        </Sheet>
      )}

      {/* Desktop: floating popup */}
      {!isMobile && isOpen && (
        <div className="w-[26rem] h-[34rem] rounded-2xl border bg-card shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom-4 duration-200">
          {chatHeader(handleClose)}
          <div className="flex-1 min-h-0">
            {activeTab === "team" ? (
              <ProjectChatPanel
                projectId={projectId}
                projectMembers={projectMembers}
                initialMessages={initialMessages}
                currentUserId={currentUserId}
                currentUserRole={currentUserRole}
                hasDriveFolder={hasDriveFolder}
              />
            ) : (
              <WhatsappChatPanel projectId={projectId} />
            )}
          </div>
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
