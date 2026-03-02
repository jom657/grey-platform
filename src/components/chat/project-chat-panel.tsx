"use client";

import { useState, useEffect, useRef } from "react";
import { MessageSquare } from "lucide-react";
import { MessageEntry, getProjectMessages, deleteProjectMessage } from "@/actions/chat";
import { ChatMessage } from "./chat-message";
import { ChatInput } from "./chat-input";

interface ProjectMember {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
}

interface ProjectChatPanelProps {
  projectId: string;
  projectMembers: ProjectMember[];
  initialMessages: MessageEntry[];
  currentUserId: string;
  currentUserRole?: string;
  hasDriveFolder?: boolean;
}

/** Group consecutive messages from the same author within 5 minutes */
function isGroupedWithPrev(messages: MessageEntry[], index: number): boolean {
  if (index === 0) return false;
  const curr = messages[index];
  const prev = messages[index - 1];
  if (prev.author.id !== curr.author.id) return false;
  if (curr.replyTo) return false; // replies always show full header
  const gap = new Date(curr.createdAt).getTime() - new Date(prev.createdAt).getTime();
  return gap < 5 * 60 * 1000;
}

export function ProjectChatPanel({
  projectId,
  projectMembers,
  initialMessages,
  currentUserId,
  currentUserRole,
  hasDriveFolder,
}: ProjectChatPanelProps) {
  const [messages, setMessages] = useState<MessageEntry[]>(initialMessages);
  const [replyTo, setReplyTo] = useState<MessageEntry | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Poll every 10 s for new messages
  useEffect(() => {
    const interval = setInterval(async () => {
      const updated = await getProjectMessages(projectId);
      setMessages(updated);
    }, 10_000);
    return () => clearInterval(interval);
  }, [projectId]);

  const handleSent = (message: MessageEntry) => {
    setMessages((prev) => [...prev, message]);
  };

  const handleDelete = async (messageId: string) => {
    const result = await deleteProjectMessage(messageId);
    if (result.success) {
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto py-2">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-6 py-12">
            <div className="h-14 w-14 rounded-full bg-muted flex items-center justify-center mb-4">
              <MessageSquare className="h-6 w-6 text-muted-foreground/50" />
            </div>
            <p className="text-sm font-semibold text-foreground/70">No messages yet</p>
            <p className="text-xs text-muted-foreground mt-1 max-w-[180px]">
              Be the first to start the conversation!
            </p>
          </div>
        ) : (
          messages.map((msg, index) => (
            <ChatMessage
              key={msg.id}
              message={msg}
              currentUserId={currentUserId}
              currentUserRole={currentUserRole}
              projectMembers={projectMembers}
              onReply={setReplyTo}
              onDelete={handleDelete}
              isGrouped={isGroupedWithPrev(messages, index)}
            />
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <ChatInput
        projectId={projectId}
        projectMembers={projectMembers}
        replyTo={replyTo}
        onReplyDismiss={() => setReplyTo(null)}
        onSent={handleSent}
        currentUserId={currentUserId}
        hasDriveFolder={hasDriveFolder}
      />
    </div>
  );
}
