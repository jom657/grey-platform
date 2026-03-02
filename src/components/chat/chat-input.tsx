"use client";

import { useState, useRef, KeyboardEvent } from "react";
import { Paperclip, X, SendHorizontal, FileText, Loader2, HardDrive } from "lucide-react";
import { MentionInput, extractMentionedUserIds } from "@/components/task/mention-input";
import { sendProjectMessage, MessageEntry } from "@/actions/chat";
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
import Link from "next/link";

interface ProjectMember {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
}

interface PendingAttachment {
  filename: string;
  originalName: string;
  mimeType: string;
  size: number;
  url: string;
  driveFileId?: string | null;
  storageType?: string;
}

interface ChatInputProps {
  projectId: string;
  projectMembers: ProjectMember[];
  replyTo: MessageEntry | null;
  onReplyDismiss: () => void;
  onSent: (message: MessageEntry) => void;
  currentUserId: string;
  hasDriveFolder?: boolean;
}

export function ChatInput({
  projectId,
  projectMembers,
  replyTo,
  onReplyDismiss,
  onSent,
  hasDriveFolder = false,
}: ChatInputProps) {
  const [content, setContent] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [drivePromptOpen, setDrivePromptOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // If no Drive folder is configured, block the upload and show the prompt.
  const guardDrive = (action: () => void) => {
    if (!hasDriveFolder) {
      setDrivePromptOpen(true);
    } else {
      action();
    }
  };

  const uploadFile = async (file: File): Promise<PendingAttachment | null> => {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("projectId", projectId);
    const res = await fetch("/api/upload/chat", { method: "POST", body: formData });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.success) return null;
    return data.file as PendingAttachment;
  };

  const doFileSelect = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsUploading(true);
    try {
      for (const file of Array.from(files)) {
        const att = await uploadFile(file);
        if (att) setPendingAttachments((prev) => [...prev, att]);
      }
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileSelect = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    guardDrive(() => doFileSelect(files));
  };

  const handleImagePaste = async (file: File): Promise<string | null> => {
    if (!hasDriveFolder) {
      setDrivePromptOpen(true);
      return null;
    }
    setIsUploading(true);
    try {
      const att = await uploadFile(file);
      if (att) {
        setPendingAttachments((prev) => [...prev, att]);
        return att.url;
      }
      return null;
    } finally {
      setIsUploading(false);
    }
  };

  const handleSend = async () => {
    if ((!content.trim() && pendingAttachments.length === 0) || isSending) return;
    setIsSending(true);
    try {
      const mentionedUserIds = extractMentionedUserIds(content, projectMembers);
      const result = await sendProjectMessage({
        projectId,
        content,
        replyToId: replyTo?.id,
        mentionedUserIds,
        attachments: pendingAttachments,
      });
      if (result.success && result.message) {
        onSent(result.message);
        setContent("");
        setPendingAttachments([]);
        onReplyDismiss();
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const removeAttachment = (index: number) => {
    setPendingAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  return (
    <>
    <AlertDialog open={drivePromptOpen} onOpenChange={setDrivePromptOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <HardDrive className="h-5 w-5 text-muted-foreground" />
            No Google Drive linked
          </AlertDialogTitle>
          <AlertDialogDescription>
            This project has no Google Drive folder linked. Files will be saved
            to local storage instead. Link a Drive folder in project settings
            to store files on Google Drive.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            Cancel
          </AlertDialogCancel>
          <Link href={`/projects/${projectId}/settings`} onClick={() => setDrivePromptOpen(false)}>
            <AlertDialogAction className="w-full">
              Go to Settings
            </AlertDialogAction>
          </Link>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <div className="border-t bg-muted/20 px-3 pt-2 pb-3 space-y-2">
      {replyTo && (
        <div className="flex items-center gap-2 rounded-lg border-l-2 border-primary/40 bg-primary/5 px-2.5 py-1.5 text-xs">
          <div className="flex-1 min-w-0">
            <span className="text-muted-foreground">Replying to </span>
            <span className="font-semibold text-primary/80">{replyTo.author.name}</span>
            <span className="text-muted-foreground">
              {": "}
              {replyTo.content.slice(0, 55)}
              {replyTo.content.length > 55 ? "…" : ""}
            </span>
          </div>
          <button
            type="button"
            onClick={onReplyDismiss}
            className="text-muted-foreground hover:text-foreground flex-shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {(pendingAttachments.length > 0 || isUploading) && (
        <div className="flex flex-wrap gap-1.5">
          {pendingAttachments.map((att, i) => {
            const isImage = att.mimeType.startsWith("image/");
            return (
              <div key={i} className="relative group">
                {isImage ? (
                  <img
                    src={att.url}
                    alt={att.originalName}
                    className="h-14 w-14 rounded-lg border object-cover shadow-sm"
                  />
                ) : (
                  <div className="flex items-center gap-1 rounded-lg border bg-muted/60 px-2 py-1 text-xs">
                    <FileText className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                    <span className="max-w-[80px] truncate">{att.originalName}</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => removeAttachment(i)}
                  className="absolute -top-1.5 -right-1.5 hidden group-hover:flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-destructive-foreground"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            );
          })}
          {isUploading && (
            <div className="flex items-center justify-center h-14 w-14 rounded-lg border bg-muted">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          )}
        </div>
      )}

      <div className="flex gap-2 items-end">
        <div className="flex-1 min-w-0">
          <MentionInput
            value={content}
            onChange={setContent}
            projectMembers={projectMembers}
            placeholder="Type a message…"
            rows={2}
            onImagePaste={handleImagePaste}
            onKeyDown={handleKeyDown}
            dropUp
          />
        </div>
        <div className="flex flex-col gap-1 flex-shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-full"
            onClick={() => guardDrive(() => fileInputRef.current?.click())}
            disabled={isUploading}
            title="Attach file"
          >
            <Paperclip className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            className="h-8 w-8 rounded-full"
            onClick={handleSend}
            disabled={isSending || (!content.trim() && pendingAttachments.length === 0)}
            title="Send message (Enter)"
          >
            {isSending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <SendHorizontal className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => handleFileSelect(e.target.files)}
      />
    </div>
    </>
  );
}
