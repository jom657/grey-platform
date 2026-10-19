"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { Loader2, MessageSquare, SendHorizonal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { sendVideoMessage } from "@/actions/video-editor";
import { cn } from "@/lib/utils";
import { Pane, SectionHeader } from "./video-shared";

export type ThreadMessage = { id: string; role: string; content: string; pending: boolean; createdAt: string };

export function VideoThread({
  projectId,
  messages,
  running,
  progress,
  blockedReason,
  onSent,
}: {
  projectId: string;
  messages: ThreadMessage[];
  running: boolean;
  progress: string | null;
  blockedReason: string | null;
  onSent: () => void;
}) {
  const [text, setText] = useState("");
  const [sending, start] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  const send = () => {
    const message = text.trim();
    if (!message) return;
    start(async () => {
      const r = await sendVideoMessage(projectId, message);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setText("");
      if (r.pending) toast("Queued: it will run after the current one.");
      onSent();
    });
  };

  return (
    <Pane className="flex h-full flex-col">
      <SectionHeader icon={MessageSquare} title="Changes" subtitle="Ask for edits in plain words. Each message makes a new version." />
      <div className="max-h-[60vh] min-h-[240px] flex-1 space-y-3 overflow-y-auto pr-1">
        {messages.map((m) =>
          m.role === "SYSTEM" ? (
            <p key={m.id} className="text-center text-[11.5px] text-muted-foreground">
              {m.content}
            </p>
          ) : (
            <div key={m.id} className={cn("flex", m.role === "USER" ? "justify-end" : "justify-start")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed",
                  m.role === "USER"
                    ? "bg-primary/12 text-foreground ring-1 ring-inset ring-primary/20"
                    : "bg-muted/60 ring-1 ring-inset ring-border/50 dark:bg-card/60"
                )}
              >
                {m.role === "ASSISTANT" ? (
                  <div className="prose prose-sm max-w-none dark:prose-invert prose-p:my-1.5 prose-ul:my-1.5 prose-headings:mb-1 prose-headings:mt-2 prose-headings:text-[13px]">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap">{m.content}</p>
                )}
                {m.pending && <p className="mt-1 text-[11px] text-muted-foreground">{running ? "Will run after the current one" : "Waiting"}</p>}
              </div>
            </div>
          )
        )}
        {running && (
          <p className="flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {progress ?? "Working…"}
          </p>
        )}
        <div ref={endRef} />
      </div>
      <div className="mt-4 space-y-2 border-t border-border/50 pt-4">
        {blockedReason && <p className="text-[12px] text-rose-600 dark:text-rose-300">{blockedReason}</p>}
        <div className="flex items-end gap-2">
          <Textarea
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={running ? "Will run after the current one…" : "e.g. make the intro 2 seconds shorter"}
            disabled={!!blockedReason || sending}
            maxLength={4000}
            className="min-h-[60px] flex-1 resize-none"
          />
          <Button onClick={send} disabled={!text.trim() || !!blockedReason || sending} size="icon" aria-label="Send">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <SendHorizonal className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    </Pane>
  );
}
