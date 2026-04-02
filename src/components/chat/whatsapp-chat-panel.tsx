"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, WifiOff } from "lucide-react";
import { getWhatsappMessages, getProjectWhatsappGroup } from "@/actions/whatsapp";
import { cn } from "@/lib/utils";

interface WaMessage {
  id: string;
  senderName: string;
  content: string;
  timestamp: string;
  isTaskCreated: boolean;
  taskId?: string | null;
}

interface WaGroup {
  id: string;
  waGroupId: string;
  name: string;
  projectId: string;
}

interface Props {
  projectId: string;
}

export function WhatsappChatPanel({ projectId }: Props) {
  const [group, setGroup] = useState<WaGroup | null | undefined>(undefined);
  const [messages, setMessages] = useState<WaMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const bottomRef = useRef<HTMLDivElement>(null);
  const esRef = useRef<EventSource | null>(null);

  // Initial load
  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      const [g, msgs] = await Promise.all([
        getProjectWhatsappGroup(projectId),
        getWhatsappMessages(projectId, 60),
      ]);
      if (cancelled) return;
      setGroup(g);
      setMessages(
        msgs.map((m) => ({
          id: m.id,
          senderName: m.senderName,
          content: m.content,
          timestamp: new Date(m.timestamp).toISOString(),
          isTaskCreated: m.isTaskCreated,
          taskId: m.taskId,
        }))
      );
      setLoading(false);
    }

    load();
    return () => { cancelled = true; };
  }, [projectId]);

  // SSE for real-time messages
  useEffect(() => {
    if (!group) return;

    const es = new EventSource(`/api/whatsapp/feed/${projectId}`);
    esRef.current = es;

    es.onmessage = (e) => {
      if (e.data?.trim() === "") return;
      try {
        const msg: WaMessage = JSON.parse(e.data);
        // If it's a task-created update, patch the existing message
        if (msg.isTaskCreated && !msg.senderName) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === msg.id ? { ...m, isTaskCreated: true, taskId: msg.taskId } : m
            )
          );
          return;
        }
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev; // dedup
          return [...prev, msg];
        });
      } catch {}
    };

    es.onerror = () => es.close();

    return () => {
      es.close();
      esRef.current = null;
    };
  }, [projectId, group]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center h-full">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!group) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 h-full text-center">
        <WifiOff className="h-8 w-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">
          No WhatsApp group linked to this project.
        </p>
        <p className="text-xs text-muted-foreground">
          Go to Project Settings → WhatsApp to link a group.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* GC name bar */}
      <div className="flex items-center gap-2 px-3 py-2 border-b shrink-0 bg-muted/30">
        <span className="h-2 w-2 rounded-full bg-green-500" />
        <span className="text-xs font-medium truncate">{group.name}</span>
      </div>

      {/* Message feed */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3 min-h-0">
        {messages.length === 0 && (
          <p className="text-xs text-muted-foreground text-center pt-4">
            No messages yet. Send a message in the WhatsApp group to see it here.
          </p>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className="flex gap-2 items-start">
            {/* Sender avatar */}
            <div
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/20 text-[10px] font-bold text-primary uppercase"
            >
              {msg.senderName.slice(0, 2)}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-baseline gap-1.5 mb-0.5">
                <span className="text-[11px] font-semibold truncate">{msg.senderName}</span>
                <span className="text-[10px] text-muted-foreground shrink-0">
                  {new Date(msg.timestamp).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              <p
                className={cn(
                  "text-xs break-words",
                  msg.content === "/task" && "text-muted-foreground italic"
                )}
              >
                {msg.content}
              </p>
              {msg.isTaskCreated && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-[10px] font-medium text-green-600 dark:text-green-400">
                  ✅ Task created
                </span>
              )}
            </div>
          </div>
        ))}

        <div ref={bottomRef} />
      </div>

      {/* Read-only footer */}
      <div className="shrink-0 border-t px-3 py-2 bg-muted/20">
        <p className="text-[11px] text-muted-foreground text-center">
          Read-only · Reply in WhatsApp
        </p>
      </div>
    </div>
  );
}
