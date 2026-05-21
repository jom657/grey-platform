"use client";

// Messages sub-tab: two-pane inbox (conversation list on the left,
// active thread on the right). Each pane scrolls independently.
//
// Network discipline:
//   - List loads once on mount.
//   - Thread loads when the active conversation changes.
//   - Send is optimistic — append to local state on submit, refetch on
//     resolve. No SSE / polling yet; refresh button re-pulls.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Loader2,
  Mail,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  getProjectConversationMessages,
  listProjectConversations,
  sendProjectMessage,
} from "@/actions/crm";
import type {
  ConversationListItem,
  SendChannel,
  ThreadMessage,
} from "@/lib/crm/conversations";

export function ProjectMessagesPanel({ projectId }: { projectId: string }) {
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const loadConversations = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const { items } = await listProjectConversations({ projectId });
      setConversations(items);
      // Auto-select the first conversation on initial load so the right
      // pane has content. Don't re-select on refetch to preserve user
      // focus.
      setActiveId((prev) => prev ?? items[0]?.id ?? null);
    } catch (err) {
      setListError(err instanceof Error ? err.message : String(err));
    } finally {
      setListLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  const active = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId]
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-[320px_1fr] h-full min-h-0">
      {/* ── Left pane: conversation list ───────────────────── */}
      {/* Tinted background distinguishes the list from the canvas + the
          thread pane on the right. Without this, the list rows blend
          into the page background and the eye has nothing to latch
          onto. */}
      <aside className="border-r border-border flex flex-col min-h-0 bg-muted/30 dark:bg-card/40">
        <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-border/80">
          <div className="flex items-baseline gap-2">
            <h3 className="text-[13px] font-semibold tracking-tight">
              Conversations
            </h3>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {conversations.length}
            </span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={loadConversations}
            disabled={listLoading}
            className="h-7 px-2"
          >
            <RefreshCw
              className={cn(
                "h-3.5 w-3.5",
                listLoading && "animate-spin"
              )}
            />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {listLoading && conversations.length === 0 && (
            <div className="flex items-center justify-center py-12 text-muted-foreground gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading…
            </div>
          )}
          {listError && (
            <div className="m-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-[12px] text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>{listError}</span>
            </div>
          )}
          {!listLoading && !listError && conversations.length === 0 && (
            <div className="px-3 py-12 text-center text-sm text-muted-foreground">
              No conversations in the linked sub-account yet.
            </div>
          )}
          {conversations.map((c) => (
            <ConversationRow
              key={c.id}
              conversation={c}
              isActive={c.id === activeId}
              onClick={() => setActiveId(c.id)}
            />
          ))}
        </div>
      </aside>

      {/* ── Right pane: thread + composer ──────────────────── */}
      <section className="flex flex-col min-h-0">
        {active ? (
          <ThreadView
            key={active.id} // remount on conversation switch — clears stale state
            projectId={projectId}
            conversation={active}
            onSent={loadConversations}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
            Select a conversation to view messages.
          </div>
        )}
      </section>
    </div>
  );
}

// ─── Conversation list row ───────────────────────────────────────────

function ConversationRow({
  conversation,
  isActive,
  onClick,
}: {
  conversation: ConversationListItem;
  isActive: boolean;
  onClick: () => void;
}) {
  // Suppress the em-dash when GHL didn't return a last-message timestamp —
  // rendering a literal "—" on every quiet conversation made the column
  // look like a row of separators rather than data.
  const ts = fmtRelative(conversation.lastMessageAt);
  const hasTime = ts !== null;

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full text-left px-3 py-2.5 border-b border-border/60 transition-colors relative",
        // Active state uses a left-edge accent stripe + tinted background
        // so the selected row is unambiguous at a glance.
        isActive
          ? "bg-primary/10 before:absolute before:left-0 before:top-0 before:bottom-0 before:w-[3px] before:bg-primary"
          : "hover:bg-card/70"
      )}
    >
      <div className="flex items-start gap-2.5">
        <ChannelIcon
          type={conversation.lastMessageType}
          className={cn(
            "h-3.5 w-3.5 mt-0.5 shrink-0",
            isActive ? "text-primary" : "text-muted-foreground"
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className={cn(
              "text-[13px] truncate",
              // Unread or active → bolder; otherwise medium. Gives the
              // eye a quick read of "what's new" without needing the
              // badge alone.
              (conversation.unreadCount > 0 || isActive)
                ? "font-semibold text-foreground"
                : "font-medium text-foreground/90"
            )}>
              {conversation.contactName}
            </p>
            {hasTime && (
              <span className="text-[10.5px] text-muted-foreground tabular-nums shrink-0">
                {ts}
              </span>
            )}
          </div>
          {conversation.lastMessageBody && (
            <p className="text-[11.5px] text-muted-foreground/90 truncate mt-0.5">
              {conversation.lastMessageBody}
            </p>
          )}
          {conversation.unreadCount > 0 && (
            <span className="inline-flex items-center mt-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums bg-primary text-slate-900 dark:text-slate-900">
              {conversation.unreadCount}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

// ─── Thread view (messages + composer) ───────────────────────────────

function ThreadView({
  projectId,
  conversation,
  onSent,
}: {
  projectId: string;
  conversation: ConversationListItem;
  onSent: () => void;
}) {
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await getProjectConversationMessages({
        projectId,
        conversationId: conversation.id,
      });
      setMessages(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [projectId, conversation.id]);

  useEffect(() => {
    load();
  }, [load]);

  // Auto-scroll to the bottom whenever messages change — standard inbox
  // behavior. We anchor by the scroll container, not window, so the
  // outer page stays put.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const inferredChannel = inferChannel(conversation.lastMessageType);

  return (
    <>
      <header className="border-b px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <p className="text-[14px] font-semibold truncate">
            {conversation.contactName}
          </p>
          <p className="text-[11px] text-muted-foreground truncate">
            {conversation.contactPhone ?? conversation.contactEmail ?? "—"}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={load}
          disabled={loading}
          className="h-7 px-2"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
        </Button>
      </header>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 py-3 space-y-2 min-h-0"
      >
        {loading && messages.length === 0 && (
          <div className="flex items-center justify-center py-12 text-muted-foreground gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading messages…
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-[12px] text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {!loading && !error && messages.length === 0 && (
          <div className="text-center text-sm text-muted-foreground py-12">
            No messages in this conversation yet.
          </div>
        )}
        {messages.map((m) => (
          <MessageBubble key={m.id} message={m} />
        ))}
      </div>

      {conversation.contactId && (
        <Composer
          projectId={projectId}
          conversationId={conversation.id}
          contactId={conversation.contactId}
          defaultChannel={inferredChannel}
          onSent={async () => {
            await load();
            onSent();
          }}
        />
      )}
    </>
  );
}

function MessageBubble({ message }: { message: ThreadMessage }) {
  const outbound = message.direction === "outbound";
  const isCall = !!message.callDuration || !!message.callStatus;

  // Outbound = navy bubble with white text. The previous `bg-primary
  // text-primary-foreground` combo produced near-invisible text on the
  // bright teal canvas because the theme's primary-foreground token
  // resolves close to the primary hue itself. Explicit slate colors
  // sidestep the token issue and guarantee WCAG-passing contrast in
  // both light and dark modes.
  return (
    <div className={cn("flex", outbound ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] rounded-2xl px-3 py-2 text-[13px] whitespace-pre-wrap break-words leading-relaxed",
          outbound
            ? "bg-slate-800 text-slate-50 dark:bg-slate-700 dark:text-slate-50 ring-1 ring-inset ring-primary/40 dark:ring-primary/30"
            : "bg-muted text-foreground"
        )}
      >
        {isCall ? (
          <div className="flex items-center gap-2">
            <Phone className="h-3.5 w-3.5" />
            <span>
              {message.callStatus ?? "Call"} ·{" "}
              {message.callDuration
                ? `${Math.round(message.callDuration)}s`
                : "no duration"}
            </span>
          </div>
        ) : (
          // Linkify URLs so the long auto-generated email links GHL
          // includes (Add to Calendar, payment receipts, etc.) become
          // clickable instead of bleeding into the surrounding text as
          // a wall of raw URL chars.
          <Linkified text={message.body} />
        )}
        <div
          className={cn(
            "text-[10px] mt-1",
            outbound ? "text-slate-300" : "text-muted-foreground"
          )}
        >
          {fmtRelative(message.dateAdded) ?? ""}
        </div>
      </div>
    </div>
  );
}

/** Renders a message body with URLs auto-linked. GHL emails often
 *  contain inline `[url]label` blocks and bare URLs that we want
 *  clickable. Anything between matched links is rendered as plain
 *  text + preserves newlines via the parent's `whitespace-pre-wrap`. */
function Linkified({ text }: { text: string | null }) {
  if (!text) {
    return <span className="italic opacity-70">(no body)</span>;
  }

  // Greedy URL regex — matches http(s)://… up to whitespace, closing
  // bracket, or end of string. Good enough for chat-grade text; not
  // perfect for every edge case, but doesn't need to be.
  const URL_RE = /https?:\/\/[^\s<>\])]+/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = URL_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(
        <span key={key++}>{text.slice(lastIndex, match.index)}</span>
      );
    }
    const url = match[0];
    parts.push(
      <a
        key={key++}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:opacity-80 break-all"
      >
        {url}
      </a>
    );
    lastIndex = match.index + url.length;
  }
  if (lastIndex < text.length) {
    parts.push(<span key={key++}>{text.slice(lastIndex)}</span>);
  }
  return <>{parts}</>;
}

// ─── Composer ────────────────────────────────────────────────────────

function Composer({
  projectId,
  conversationId,
  contactId,
  defaultChannel,
  onSent,
}: {
  projectId: string;
  conversationId: string;
  contactId: string;
  defaultChannel: SendChannel;
  onSent: () => Promise<void>;
}) {
  const [body, setBody] = useState("");
  const [channel, setChannel] = useState<SendChannel>(defaultChannel);
  const [subject, setSubject] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isEmail = channel === "Email";

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setSending(true);
    setError(null);
    try {
      await sendProjectMessage({
        projectId,
        conversationId,
        contactId,
        channel,
        body: body.trim(),
        subject: isEmail && subject.trim() ? subject.trim() : undefined,
      });
      setBody("");
      setSubject("");
      await onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      onSubmit={handleSend}
      className="border-t px-4 py-3 space-y-2 bg-card/60"
    >
      <div className="flex items-center gap-2">
        <select
          value={channel}
          onChange={(e) => setChannel(e.target.value as SendChannel)}
          className="rounded-md border border-border/60 bg-background px-2 py-1 text-[12px]"
          disabled={sending}
        >
          <option value="SMS">SMS</option>
          <option value="Email">Email</option>
          <option value="WhatsApp">WhatsApp</option>
          <option value="IG">Instagram DM</option>
          <option value="FB">Facebook DM</option>
        </select>
        {isEmail && (
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject"
            disabled={sending}
            className="flex-1 rounded-md border border-border/60 bg-background px-2 py-1 text-[13px]"
          />
        )}
      </div>
      <div className="flex items-start gap-2">
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={`Type your ${channel} message…`}
          disabled={sending}
          rows={2}
          className="flex-1 rounded-md border border-border/60 bg-background px-3 py-2 text-[13px] outline-none resize-none focus:ring-2 focus:ring-primary/40"
          onKeyDown={(e) => {
            // Cmd/Ctrl+Enter to send. Plain Enter stays for newlines.
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              handleSend(e as unknown as React.FormEvent);
            }
          }}
        />
        <Button type="submit" disabled={sending || !body.trim()} size="sm">
          {sending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
        </Button>
      </div>
      {error && (
        <p className="text-[11px] text-rose-500 flex items-center gap-1">
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
    </form>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────

/** Per-row channel icon component. Selecting which lucide icon to
 *  render inline keeps the React rule about not building components
 *  during render happy (vs. `const Icon = channelIcon(...)`). */
function ChannelIcon({
  type,
  className,
}: {
  type: string | null;
  className?: string;
}) {
  const t = (type ?? "").toUpperCase();
  if (t.includes("EMAIL")) return <Mail className={className} />;
  if (t.includes("CALL")) return <Phone className={className} />;
  return <MessageSquare className={className} />;
}

function inferChannel(type: string | null): SendChannel {
  const t = (type ?? "").toUpperCase();
  if (t.includes("EMAIL")) return "Email";
  if (t.includes("WHATSAPP")) return "WhatsApp";
  if (t.includes("IG") || t.includes("INSTAGRAM")) return "IG";
  if (t.includes("FB") || t.includes("FACEBOOK")) return "FB";
  return "SMS";
}

/** Compact relative time — "5m", "3h", "Yesterday", "May 14".
 *  Returns null for missing/invalid timestamps so callers can choose to
 *  hide the field entirely rather than render a placeholder em-dash. */
function fmtRelative(iso: string | null): string | null {
  if (!iso) return null;
  const d = Date.parse(iso);
  if (Number.isNaN(d)) return null;
  const diff = Date.now() - d;
  const min = Math.round(diff / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.round(hr / 24);
  if (day === 1) return "Yesterday";
  if (day < 7) return `${day}d`;
  return new Date(d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}
