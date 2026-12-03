"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loader2, WifiOff, Send, Paperclip, FileText, Pin } from "lucide-react";
import { usePlatformBrand } from "@/components/shared/brand-context";
import {
  getWhatsappMessages,
  getProjectWhatsappGroup,
  sendWhatsappMessage,
  getProjectGroupParticipants,
  pinWhatsappMessage,
} from "@/actions/whatsapp";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface WaMessage {
  id: string;
  senderName: string;
  content: string;
  timestamp: string;
  isTaskCreated: boolean;
  isOutbound?: boolean;
  taskId?: string | null;
  mediaType?: string | null; // "image" | "document"
  mediaUrl?: string | null;
  mediaMimeType?: string | null;
  mediaFilename?: string | null;
  /** Client-side only — undefined for persisted rows. */
  pendingStatus?: "sending" | "sent" | "failed";
  pendingTempId?: string;
  /** Client-side blob URL for optimistic media bubbles. */
  pendingMediaBlobUrl?: string;
}

interface WaGroup {
  canSend: boolean;
  id: string;
  waGroupId: string;
  name: string;
  projectId: string;
}

function isSameDay(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

// "Today" / "Yesterday" / "Aug 18, 2026" — the divider label between days.
function dayLabel(ts: string): string {
  const d = new Date(ts);
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: d.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}

type WaRow = Awaited<ReturnType<typeof getWhatsappMessages>>["messages"][number];

function mapRow(m: WaRow): WaMessage {
  return {
    id: m.id,
    senderName: m.senderName,
    content: m.content,
    timestamp: new Date(m.timestamp).toISOString(),
    isTaskCreated: m.isTaskCreated,
    isOutbound: m.isOutbound,
    taskId: m.taskId,
    mediaType: m.mediaType,
    mediaUrl: m.mediaUrl,
    mediaMimeType: m.mediaMimeType,
    mediaFilename: m.mediaFilename,
  };
}

const PAGE_SIZE = 20;

interface Props {
  projectId: string;
}

export function WhatsappChatPanel({ projectId }: Props) {
  const [group, setGroup] = useState<WaGroup | null | undefined>(undefined);
  const brand = usePlatformBrand();
  const [messages, setMessages] = useState<WaMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [composerBody, setComposerBody] = useState("");
  const [sending, setSending] = useState(false);
  const [pinningId, setPinningId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const esRef = useRef<EventSource | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Whether the user is pinned near the bottom (drives auto-scroll on new msgs).
  const stickToBottomRef = useRef(true);
  // Set right before a "load older" prepend so useLayoutEffect can restore the
  // scroll position (keeping the user anchored on what they were reading).
  const prependRef = useRef<{ prevHeight: number; prevTop: number } | null>(null);

  // Mention picker state
  const [participants, setParticipants] = useState<
    Array<{ jid: string; name: string; phone: string }>
  >([]);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionFilter, setMentionFilter] = useState("");
  const [mentionIndex, setMentionIndex] = useState(0);

  // Cache participants on mount (one fetch per panel open)
  useEffect(() => {
    void getProjectGroupParticipants(projectId).then(setParticipants);
  }, [projectId]);

  const filteredParticipants = participants
    .filter((p) => {
      if (!mentionFilter) return true;
      const f = mentionFilter.toLowerCase();
      return (
        p.name.toLowerCase().includes(f) ||
        p.phone.toLowerCase().includes(f)
      );
    })
    .slice(0, 8);

  // Initial load
  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      stickToBottomRef.current = true;
      const [g, res] = await Promise.all([
        getProjectWhatsappGroup(projectId),
        getWhatsappMessages(projectId, PAGE_SIZE),
      ]);
      if (cancelled) return;
      setGroup(g);
      setMessages(res.messages.map(mapRow));
      setHasMore(res.hasMore);
      setLoading(false);
    }

    load();
    return () => {
      cancelled = true;
    };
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
          // If we've already got a row with this DB id, merge the incoming
          // fields onto it — the drive-archive worker re-broadcasts with a
          // patched mediaUrl (Whapi URL → permanent Drive URL) after
          // uploading, and we want the bubble to swap in place. Preserves
          // any client-only fields (pendingStatus, pendingMediaBlobUrl).
          const existingIdx = prev.findIndex((m) => m.id === msg.id);
          if (existingIdx >= 0) {
            const next = prev.slice();
            next[existingIdx] = { ...next[existingIdx], ...msg };
            return next;
          }

          // If an optimistic pending bubble matches this echo (same content,
          // outbound, still pending or just-sent), swap it in place rather
          // than rendering twice.
          const incomingIsOutbound =
            /\(via [^)]+\)$/.test(msg.senderName ?? "") || msg.isOutbound;
          if (incomingIsOutbound) {
            const idx = prev.findIndex(
              (m) =>
                m.pendingTempId &&
                m.content === msg.content &&
                (m.pendingStatus === "sending" || m.pendingStatus === "sent")
            );
            if (idx >= 0) {
              const next = prev.slice();
              next[idx] = { ...msg, isOutbound: true };
              return next;
            }
          }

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

  // Auto-scroll to bottom on new messages — but only when the user is already
  // near the bottom, so a "load older" prepend (or reading history) doesn't
  // yank the view down.
  useEffect(() => {
    if (stickToBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages]);

  // After a "load older" prepend, restore scroll so the user stays anchored on
  // the message they were reading (prepended content added above shifts it).
  useLayoutEffect(() => {
    const p = prependRef.current;
    const feed = feedRef.current;
    if (p && feed) {
      feed.scrollTop = feed.scrollHeight - p.prevHeight + p.prevTop;
      prependRef.current = null;
    }
  });

  const onFeedScroll = () => {
    const feed = feedRef.current;
    if (!feed) return;
    stickToBottomRef.current =
      feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
  };

  async function loadMore() {
    const feed = feedRef.current;
    const oldest = messages[0];
    if (loadingMore || !hasMore || !oldest || !feed) return;
    const prevHeight = feed.scrollHeight;
    const prevTop = feed.scrollTop;
    setLoadingMore(true);
    stickToBottomRef.current = false;
    try {
      const res = await getWhatsappMessages(projectId, PAGE_SIZE, oldest.id);
      prependRef.current = { prevHeight, prevTop };
      setMessages((prev) => [...res.messages.map(mapRow), ...prev]);
      setHasMore(res.hasMore);
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleSend() {
    const body = composerBody.trim();
    if (!body || sending) return;
    stickToBottomRef.current = true;

    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimistic: WaMessage = {
      id: tempId,
      senderName: `You (via ${brand.name})`,
      content: body,
      timestamp: new Date().toISOString(),
      isTaskCreated: false,
      isOutbound: true,
      pendingStatus: "sending",
      pendingTempId: tempId,
    };
    setMessages((prev) => [...prev, optimistic]);
    setComposerBody("");
    setSending(true);

    try {
      const result = await sendWhatsappMessage(projectId, body);
      setMessages((prev) =>
        prev.map((m) =>
          m.pendingTempId === tempId
            ? { ...m, pendingStatus: result.ok ? "sent" : "failed" }
            : m
        )
      );
    } catch {
      setMessages((prev) =>
        prev.map((m) =>
          m.pendingTempId === tempId ? { ...m, pendingStatus: "failed" } : m
        )
      );
    } finally {
      setSending(false);
    }
  }

  async function handlePin(msg: WaMessage) {
    if (msg.isTaskCreated || pinningId === msg.id) return;
    setPinningId(msg.id);
    try {
      const result = await pinWhatsappMessage(msg.id);
      if (result.ok) {
        toast.success("Task created from this message");
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id
              ? { ...m, isTaskCreated: true, taskId: result.taskId ?? null }
              : m
          )
        );
      } else {
        toast.error(result.error);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to pin");
    } finally {
      setPinningId(null);
    }
  }

  async function handleSendMedia(file: File) {
    if (sending) return;
    stickToBottomRef.current = true;

    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const blobUrl = URL.createObjectURL(file);
    const isImg = file.type.startsWith("image/");

    const optimistic: WaMessage = {
      id: tempId,
      senderName: `You (via ${brand.name})`,
      content: composerBody.trim(),
      timestamp: new Date().toISOString(),
      isTaskCreated: false,
      isOutbound: true,
      mediaType: isImg ? "image" : "document",
      mediaMimeType: file.type,
      mediaFilename: isImg ? null : file.name,
      pendingStatus: "sending",
      pendingTempId: tempId,
      pendingMediaBlobUrl: blobUrl,
    };
    setMessages((prev) => [...prev, optimistic]);
    const caption = composerBody.trim();
    setComposerBody("");
    setSending(true);

    try {
      const fd = new FormData();
      fd.append("projectId", projectId);
      fd.append("caption", caption);
      fd.append("file", file);
      const res = await fetch("/api/whatsapp/send-media", { method: "POST", body: fd });
      const data = (await res.json()) as { ok: boolean; error?: string };
      setMessages((prev) =>
        prev.map((m) =>
          m.pendingTempId === tempId
            ? { ...m, pendingStatus: data.ok ? "sent" : "failed" }
            : m
        )
      );
      if (!data.ok) console.warn("[WA media send]", data.error);
    } catch (err) {
      console.warn("[WA media send]", err);
      setMessages((prev) =>
        prev.map((m) =>
          m.pendingTempId === tempId ? { ...m, pendingStatus: "failed" } : m
        )
      );
    } finally {
      setSending(false);
    }
  }

  async function handleRetry(failed: WaMessage) {
    setMessages((prev) =>
      prev.map((m) =>
        m.pendingTempId === failed.pendingTempId
          ? { ...m, pendingStatus: "sending" }
          : m
      )
    );
    try {
      const result = await sendWhatsappMessage(projectId, failed.content);
      setMessages((prev) =>
        prev.map((m) =>
          m.pendingTempId === failed.pendingTempId
            ? { ...m, pendingStatus: result.ok ? "sent" : "failed" }
            : m
        )
      );
    } catch {
      setMessages((prev) =>
        prev.map((m) =>
          m.pendingTempId === failed.pendingTempId
            ? { ...m, pendingStatus: "failed" }
            : m
        )
      );
    }
  }

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center h-full bg-card">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!group) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 h-full text-center bg-card">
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
    <div className="flex flex-col h-full bg-card">
      {/* GC name bar */}
      <div className="flex items-center gap-2 px-3 py-2 border-b shrink-0 bg-muted/30">
        <span className="h-2 w-2 rounded-full bg-green-500" />
        <span className="text-xs font-medium truncate">{group.name}</span>
      </div>

      {/* Message feed */}
      <div
        ref={feedRef}
        onScroll={onFeedScroll}
        className="flex-1 overflow-x-hidden overflow-y-auto px-3 py-3 space-y-3 min-h-0"
      >
        {messages.length === 0 && (
          <p className="text-xs text-muted-foreground text-center pt-4">
            No messages yet. Send a message in the WhatsApp group to see it here.
          </p>
        )}

        {/* Load older messages */}
        {hasMore && (
          <div className="flex justify-center pb-1">
            <button
              onClick={() => void loadMore()}
              disabled={loadingMore}
              className="inline-flex h-7 items-center gap-1.5 rounded-full bg-muted/60 px-3 text-[11px] font-medium text-muted-foreground ring-1 ring-inset ring-border/60 transition-colors hover:bg-muted disabled:opacity-60"
            >
              {loadingMore ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" /> Loading…
                </>
              ) : (
                "Load more messages"
              )}
            </button>
          </div>
        )}

        {messages.map((msg, i) => {
          const prev = messages[i - 1];
          const showDay = !prev || !isSameDay(prev.timestamp, msg.timestamp);
          return (
          <Fragment key={msg.id}>
          {showDay && (
            <div className="flex items-center justify-center py-1">
              <span className="rounded-full bg-muted/70 px-2.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {dayLabel(msg.timestamp)}
              </span>
            </div>
          )}
          <div
            className={cn(
              "group flex gap-2 items-end",
              msg.isOutbound ? "flex-row-reverse" : "flex-row"
            )}
          >
            {/* Avatar — only on incoming messages (WhatsApp style) */}
            {!msg.isOutbound && (
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/20 text-primary text-[10px] font-bold uppercase">
                {msg.senderName.slice(0, 2)}
              </div>
            )}

            {/* Bubble column */}
            <div
              className={cn(
                "flex flex-col gap-0.5 max-w-[78%] min-w-0",
                msg.isOutbound ? "items-end" : "items-start"
              )}
            >
              {/* Sender name + time row */}
              <div
                className={cn(
                  "flex items-baseline gap-1.5",
                  msg.isOutbound && "flex-row-reverse"
                )}
              >
                {!msg.isOutbound && (
                  <span className="text-[11px] font-semibold text-primary truncate max-w-[160px]">
                    {msg.senderName}
                  </span>
                )}
                <span
                  className="text-[10px] text-muted-foreground shrink-0"
                  title={new Date(msg.timestamp).toLocaleString()}
                >
                  {new Date(msg.timestamp).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>

              {/* Message bubble */}
              <div
                className={cn(
                  "rounded-2xl px-3 py-1.5 text-xs break-words",
                  msg.isOutbound
                    ? "bg-emerald-500/15 text-foreground rounded-br-sm"
                    : "bg-muted/60 text-foreground rounded-bl-sm",
                  msg.pendingStatus === "sending" && "opacity-60",
                  msg.content === "/task" && "italic text-muted-foreground",
                  msg.mediaType && "p-1.5"
                )}
              >
                {/* Image */}
                {msg.mediaType === "image" && (
                  <a
                    href={msg.pendingMediaBlobUrl ?? msg.mediaUrl ?? "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={msg.pendingMediaBlobUrl ?? msg.mediaUrl ?? ""}
                      alt={msg.content || "Image"}
                      className="max-w-full max-h-64 rounded-xl object-cover"
                    />
                  </a>
                )}

                {/* Document */}
                {msg.mediaType === "document" && (
                  <a
                    href={msg.mediaUrl ?? msg.pendingMediaBlobUrl ?? "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-foreground/5"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-500">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="truncate text-xs font-medium">
                        {msg.mediaFilename ?? "Document"}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        {(msg.mediaMimeType ?? "").split("/")[1]?.toUpperCase() ?? "FILE"}
                      </p>
                    </div>
                  </a>
                )}

                {/* Caption / text body — shown below media or as the bubble body for text-only */}
                {msg.content && (
                  <p
                    className={cn(
                      // Preserve digest newlines + break long URLs so the bubble
                      // never overflows the panel horizontally.
                      "whitespace-pre-wrap [overflow-wrap:anywhere]",
                      msg.mediaType ? "mt-1.5 px-1.5 pb-1" : ""
                    )}
                  >
                    {msg.content}
                  </p>
                )}
              </div>

              {/* Status row (sent/failed) for outbound */}
              {msg.isOutbound && (
                <span
                  className={cn(
                    "text-[10px] uppercase tracking-wide shrink-0",
                    msg.pendingStatus === "failed" && "text-destructive",
                    msg.pendingStatus === "sending" && "text-muted-foreground",
                    (msg.pendingStatus === "sent" || !msg.pendingStatus) &&
                      "text-emerald-500"
                  )}
                >
                  {msg.pendingStatus === "sending" && "sending…"}
                  {msg.pendingStatus === "failed" && (
                    <button
                      onClick={() => void handleRetry(msg)}
                      className="underline"
                    >
                      failed — retry
                    </button>
                  )}
                  {(msg.pendingStatus === "sent" ||
                    (!msg.pendingStatus && msg.isOutbound)) && "✓ sent"}
                </span>
              )}

              {/* Task-created pill */}
              {msg.isTaskCreated && (
                <span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-[10px] font-medium text-green-600 dark:text-green-400">
                  ✅ Task created
                </span>
              )}
            </div>

            {/* Pin button — right side, after the bubble. Only on inbound
                messages and only when not yet turned into a task. */}
            {group?.canSend && !msg.isOutbound && !msg.isTaskCreated && !msg.pendingStatus && (
              <button
                onClick={() => void handlePin(msg)}
                disabled={pinningId === msg.id}
                title="Pin this message — create a task"
                className={cn(
                  "h-7 w-7 shrink-0 self-center rounded-full bg-card/80 border border-border/60 flex items-center justify-center text-muted-foreground hover:text-amber-500 hover:border-amber-500/40 transition-all",
                  "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                  pinningId === msg.id && "opacity-100"
                )}
              >
                {pinningId === msg.id ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Pin className="h-3 w-3" />
                )}
              </button>
            )}
          </div>
          </Fragment>
          );
        })}

        <div ref={bottomRef} />
      </div>

      {!group?.canSend && (
        <p className="shrink-0 border-t bg-card/40 p-3 text-center text-xs text-muted-foreground">
          Read only: this group uses the agency&apos;s number.
        </p>
      )}

      {/* Composer */}
      {group?.canSend && (
      <div className="shrink-0 border-t bg-card/40 p-2 relative">
        {/* @-mention picker */}
        {mentionOpen && filteredParticipants.length > 0 && (
          <div className="absolute bottom-full left-2 right-2 mb-1 max-h-48 overflow-y-auto rounded-lg border border-border/60 bg-popover shadow-lg z-10">
            {filteredParticipants.map((p, i) => (
              <button
                key={p.jid}
                type="button"
                onClick={() => insertMention(p)}
                onMouseEnter={() => setMentionIndex(i)}
                className={cn(
                  "w-full flex items-center gap-2 px-2 py-1.5 text-left text-xs hover:bg-muted/60",
                  i === mentionIndex && "bg-muted/60"
                )}
              >
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/20 text-primary text-[9px] font-bold uppercase">
                  {p.name.slice(0, 2)}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="truncate font-medium">{p.name}</p>
                  <p className="truncate text-[10px] text-muted-foreground">
                    +{p.phone}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            value={composerBody}
            onChange={(e) => {
              const next = e.target.value;
              setComposerBody(next);
              // Detect @-trigger immediately before the caret
              const caret = e.target.selectionStart ?? next.length;
              const upTo = next.slice(0, caret);
              const m = upTo.match(/(?:^|\s)@([\w+\d]*)$/);
              if (m && participants.length > 0) {
                setMentionFilter(m[1]);
                setMentionOpen(true);
                setMentionIndex(0);
              } else {
                setMentionOpen(false);
              }
            }}
            onKeyDown={(e) => {
              if (mentionOpen && filteredParticipants.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMentionIndex((i) =>
                    Math.min(i + 1, filteredParticipants.length - 1)
                  );
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMentionIndex((i) => Math.max(i - 1, 0));
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  insertMention(filteredParticipants[mentionIndex]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setMentionOpen(false);
                  return;
                }
              }
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Reply to the group… (@ to mention · Ctrl+Enter to send)"
            className="flex-1 min-h-[36px] max-h-[120px] resize-y rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
            disabled={sending}
            rows={1}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleSendMedia(f);
              e.target.value = "";
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={sending}
            className="h-8 w-8 rounded-md border border-border/60 bg-background flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/60 disabled:opacity-50"
            title="Attach image or PDF"
          >
            <Paperclip className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => void handleSend()}
            disabled={sending || composerBody.trim().length === 0}
            className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50 flex items-center gap-1.5"
          >
            {sending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Send
          </button>
        </div>
      </div>
      )}
    </div>
  );

  function insertMention(p: { phone: string }) {
    setComposerBody((prev) => {
      const ta = textareaRef.current;
      const caret = ta?.selectionStart ?? prev.length;
      const upTo = prev.slice(0, caret);
      // Replace the trailing @<partial> token with the full mention
      const replaced = upTo.replace(/(?:^|\s)@[\w+\d]*$/, (m) => {
        const lead = m.startsWith(" ") ? " " : "";
        return `${lead}@${p.phone} `;
      });
      return replaced + prev.slice(caret);
    });
    setMentionOpen(false);
    // Refocus after state update
    setTimeout(() => textareaRef.current?.focus(), 0);
  }
}
