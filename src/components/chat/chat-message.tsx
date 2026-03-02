"use client";

import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Reply, Trash2, Download, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { renderCommentWithMentions } from "@/components/task/mention-input";
import { MessageEntry } from "@/actions/chat";

interface ProjectMember {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
}

interface ChatMessageProps {
  message: MessageEntry;
  currentUserId: string;
  currentUserRole?: string;
  projectMembers: ProjectMember[];
  onReply: (message: MessageEntry) => void;
  onDelete: (messageId: string) => void;
  /** When true, avatar and author name are hidden (consecutive message from same author) */
  isGrouped?: boolean;
}

export function ChatMessage({
  message,
  currentUserId,
  currentUserRole,
  projectMembers,
  onReply,
  onDelete,
  isGrouped = false,
}: ChatMessageProps) {
  const isOwn = message.author.id === currentUserId;
  const isAdmin = currentUserRole === "ADMIN";
  const canDelete = isOwn || isAdmin;
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete message?</AlertDialogTitle>
            <AlertDialogDescription>
              This message will be permanently deleted and cannot be recovered.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => onDelete(message.id)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div
        className={cn(
          "group relative flex gap-2.5 px-3 hover:bg-muted/25 rounded-lg transition-colors",
          isGrouped ? "py-0.5" : "py-2 mt-0.5"
        )}
      >
        {/* Avatar column — fixed width so grouped messages stay aligned */}
        <div className="w-8 flex-shrink-0 pt-0.5">
          {!isGrouped && (
            <UserAvatar
              name={message.author.name}
              image={message.author.image}
              className="h-8 w-8"
            />
          )}
        </div>

        <div className="flex-1 min-w-0">
          {!isGrouped && (
            <div className="flex items-baseline gap-2 mb-0.5">
              <span className="text-sm font-semibold leading-none">
                {message.author.name || "Unknown"}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {formatDistanceToNow(new Date(message.createdAt), { addSuffix: true })}
              </span>
            </div>
          )}

          {message.replyTo && (
            <div className="mb-1.5 flex gap-1.5 pl-2 border-l-2 border-primary/40 bg-primary/5 rounded-r py-1 pr-2 max-w-full">
              <div className="min-w-0">
                <span className="text-[11px] font-semibold text-primary/80">
                  {message.replyTo.author.name}
                </span>
                <p className="text-[11px] text-muted-foreground truncate">
                  {message.replyTo.content.slice(0, 80)}
                  {message.replyTo.content.length > 80 ? "…" : ""}
                </p>
              </div>
            </div>
          )}

          {message.content && (
            <div className="text-sm break-words whitespace-pre-wrap leading-relaxed text-foreground/90">
              {renderCommentWithMentions(message.content, projectMembers)}
            </div>
          )}

          {message.attachments.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {message.attachments.map((att) => {
                const isImage = att.mimeType.startsWith("image/");
                if (isImage) {
                  return (
                    <a
                      key={att.id}
                      href={att.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded-xl overflow-hidden border hover:opacity-90 transition-opacity shadow-sm"
                    >
                      <img
                        src={att.url}
                        alt={att.originalName}
                        className="h-28 max-w-[220px] object-cover"
                      />
                    </a>
                  );
                }
                return (
                  <a
                    key={att.id}
                    href={att.url}
                    download={att.originalName}
                    className="flex items-center gap-1.5 rounded-lg border bg-muted/60 px-2.5 py-1.5 text-xs hover:bg-muted transition-colors"
                  >
                    <FileText className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                    <span className="max-w-[140px] truncate">{att.originalName}</span>
                    <Download className="h-3 w-3 text-muted-foreground ml-0.5 flex-shrink-0" />
                  </a>
                );
              })}
            </div>
          )}
        </div>

        {/* Hover action pill */}
        <div className="absolute right-2 top-1.5 flex items-center opacity-0 group-hover:opacity-100 transition-opacity bg-background border shadow-sm rounded-full px-1 py-0.5 gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="h-5 w-5 rounded-full hover:bg-muted"
            onClick={() => onReply(message)}
            title="Reply"
          >
            <Reply className="h-3 w-3" />
          </Button>
          {canDelete && (
            <Button
              variant="ghost"
              size="icon"
              className="h-5 w-5 rounded-full text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={() => setConfirmOpen(true)}
              title="Delete"
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
