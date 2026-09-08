"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  Inbox,
  Phone,
  Radio,
  CircleDashed,
  RefreshCw,
  Send,
  CalendarCheck,
  Archive,
  ThumbsUp,
  ThumbsDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  LeadStatusChip,
  LeadAvatar,
  relativeTime,
  formatMessageDate,
  leadTitle,
} from "@/components/lsa/lsa-ui";
import type { LsaLeadListItem, LsaThreadMessage } from "@/actions/lsa-automation";

const SOURCE_LABEL: Record<string, string> = {
  LEAD: "Lead",
  AUTO_REPLY: "Auto-reply",
  FOLLOWUP: "Follow-up",
  MANUAL: "Team",
};

type ActionResult = { ok: true } | { error: string };

export type LsaInboxActions = {
  onReply?: (leadId: string, text: string) => Promise<ActionResult>;
  onMark?: (leadId: string, status: "BOOKED" | "ARCHIVED") => Promise<ActionResult>;
  onFeedback?: (leadId: string, rating: "GOOD" | "BAD") => Promise<ActionResult>;
};

export function LsaInboxView({
  loadLeads,
  loadThread,
  onRefresh,
  actions,
}: {
  loadLeads: () => Promise<LsaLeadListItem[]>;
  loadThread: (leadId: string) => Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }>;
  onRefresh?: () => Promise<
    { ok: true; leads?: number; withMessages?: number } | { error: string }
  >;
  actions?: LsaInboxActions;
}) {
  const [leads, setLeads] = useState<LsaLeadListItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, startRefresh] = useTransition();

  const refresh = useCallback(async () => {
    try {
      const rows = await loadLeads();
      setLeads(rows);
      setActiveId((cur) => cur ?? rows[0]?.id ?? null);
    } finally {
      setLoaded(true);
    }
  }, [loadLeads]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function onRefreshClick() {
    if (!onRefresh) return;
    startRefresh(async () => {
      const res = await onRefresh();
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      await refresh();
      if ("leads" in res && typeof res.leads === "number") {
        toast.success(
          `Synced ${res.leads} lead${res.leads === 1 ? "" : "s"}, ${res.withMessages ?? 0} with messages`
        );
      } else {
        toast.success("Refreshed from Google");
      }
    });
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-[300px_1fr] min-h-[540px] rounded-xl border border-border/60 overflow-hidden">
      <div className="flex flex-col border-b border-border/50 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between gap-2 px-3 h-12 border-b border-border/50 shrink-0">
          <span className="text-[12px] font-semibold tabular-nums">
            {leads.length} conversation{leads.length === 1 ? "" : "s"}
          </span>
          {onRefresh && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1.5 text-[11.5px]"
              disabled={refreshing}
              onClick={onRefreshClick}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto max-h-[70vh]">
          {!loaded ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-muted-foreground">
              <CircleDashed className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : leads.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-muted/60 ring-1 ring-inset ring-border/60">
                <Radio className="h-4 w-4 text-muted-foreground" />
              </div>
              <p className="text-[12px] text-muted-foreground max-w-[200px]">
                No leads synced yet. Try Refresh to pull the latest from Google.
              </p>
            </div>
          ) : (
            <ul>
              {leads.map((l) => {
                const active = activeId === l.id;
                return (
                  <li key={l.id}>
                    <button
                      onClick={() => setActiveId(l.id)}
                      className={`group relative flex w-full items-center gap-3 px-3 py-2.5 text-left border-b border-border/25 transition-colors ${
                        active ? "bg-emerald-500/[0.07]" : "hover:bg-muted/30"
                      }`}
                    >
                      <span
                        aria-hidden
                        className={`absolute left-0 top-2 bottom-2 w-[2.5px] rounded-r-full bg-emerald-500 transition-opacity ${
                          active ? "opacity-100" : "opacity-0"
                        }`}
                      />
                      <LeadAvatar id={l.id} name={leadTitle(l.contactName, l.serviceId)} size={36} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-semibold truncate leading-tight">
                            {leadTitle(l.contactName, l.serviceId)}
                          </span>
                          <span
                            className="text-[10px] text-muted-foreground tabular-nums shrink-0"
                            title={formatMessageDate(l.lastMessageAt)}
                          >
                            {relativeTime(l.lastMessageAt)}
                          </span>
                        </div>
                        {l.preview ? (
                          <p className="mt-1 text-[11px] text-muted-foreground truncate leading-snug">
                            {l.preview}
                          </p>
                        ) : (
                          l.phone && (
                            <p className="mt-1 inline-flex items-center gap-1 text-[10.5px] text-muted-foreground tabular-nums">
                              <Phone className="h-3 w-3 shrink-0" />
                              {l.phone}
                            </p>
                          )
                        )}
                        <div className="mt-1">
                          <LeadStatusChip status={l.status} />
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {activeId ? (
        <ThreadPane
          key={activeId}
          leadId={activeId}
          loadThread={loadThread}
          actions={actions}
          onChanged={refresh}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-muted/60 ring-1 ring-inset ring-border/60">
            <Inbox className="h-5 w-5 text-muted-foreground" />
          </div>
          <p className="text-[13px] text-muted-foreground">Select a lead to view the conversation.</p>
        </div>
      )}
    </div>
  );
}

function ThreadPane({
  leadId,
  loadThread,
  actions,
  onChanged,
}: {
  leadId: string;
  loadThread: (leadId: string) => Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }>;
  actions?: LsaInboxActions;
  onChanged?: () => void | Promise<void>;
}) {
  const [lead, setLead] = useState<LsaLeadListItem | null>(null);
  const [messages, setMessages] = useState<LsaThreadMessage[]>([]);
  const [body, setBody] = useState("");
  const [pending, startTransition] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const t = await loadThread(leadId);
    setLead(t.lead);
    setMessages(t.messages);
  }, [leadId, loadThread]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    void load();
  }, [load]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    endRef.current?.scrollIntoView();
  }, [messages.length]);

  const terminal = lead?.status === "BOOKED" || lead?.status === "ARCHIVED";

  function run(fn: () => Promise<ActionResult>, okMsg: string, after?: () => void) {
    startTransition(async () => {
      const res = await fn();
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success(okMsg);
      after?.();
      await load();
      await onChanged?.();
    });
  }

  function send() {
    const text = body.trim();
    if (!text || !actions?.onReply) return;
    run(() => actions.onReply!(leadId, text), "Reply sent", () => setBody(""));
  }

  return (
    <div className="flex flex-col max-h-[70vh]">
      <div className="flex items-center justify-between gap-2 px-4 h-12 border-b border-border/50 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <LeadAvatar id={leadId} name={leadTitle(lead?.contactName, lead?.serviceId)} size={30} />
          <p className="text-[13px] font-semibold truncate">
            {leadTitle(lead?.contactName, lead?.serviceId)}
          </p>
          {lead && <LeadStatusChip status={lead.status} />}
        </div>
        {actions && (
          <div className="flex items-center gap-1 shrink-0">
            {actions.onMark && (
              <>
                <ThreadAction
                  icon={CalendarCheck}
                  label="Booked"
                  tone="emerald"
                  disabled={pending || terminal}
                  onClick={() => run(() => actions.onMark!(leadId, "BOOKED"), "Marked booked")}
                />
                <ThreadAction
                  icon={Archive}
                  label="Archive"
                  tone="slate"
                  disabled={pending || terminal}
                  onClick={() => run(() => actions.onMark!(leadId, "ARCHIVED"), "Archived")}
                />
              </>
            )}
            {actions.onFeedback && (
              <>
                <span className="mx-0.5 h-5 w-px bg-border/60" />
                <ThreadAction
                  icon={ThumbsUp}
                  label="Rate good"
                  tone="emerald"
                  disabled={pending || lead?.feedbackSubmitted}
                  onClick={() => run(() => actions.onFeedback!(leadId, "GOOD"), "Feedback sent to Google")}
                />
                <ThreadAction
                  icon={ThumbsDown}
                  label="Rate bad"
                  tone="rose"
                  disabled={pending || lead?.feedbackSubmitted}
                  onClick={() => run(() => actions.onFeedback!(leadId, "BAD"), "Feedback sent to Google")}
                />
              </>
            )}
          </div>
        )}
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {messages.length === 0 && (
          <div className="flex items-center justify-center py-10 text-[12px] text-muted-foreground">
            No messages yet.
          </div>
        )}
        {messages.map((m) => {
          const outbound = m.direction === "OUTBOUND";
          return (
            <div key={m.id} className={`flex flex-col gap-1 ${outbound ? "items-end" : "items-start"}`}>
              <div
                className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed ring-1 ring-inset ${
                  outbound
                    ? "bg-emerald-500/12 ring-emerald-500/20 rounded-br-md"
                    : "bg-muted/70 ring-border/50 rounded-bl-md"
                }`}
              >
                {m.body}
              </div>
              <div className="flex items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
                <span className="font-medium">{SOURCE_LABEL[m.source] ?? m.source}</span>
                <span aria-hidden>·</span>
                <span className="tabular-nums">{formatMessageDate(m.sentAt)}</span>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      {actions?.onReply && (
        <div className="border-t border-border/50 p-3 shrink-0">
          <div className="flex items-end gap-2">
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={2}
              placeholder="Type a reply…  (⌘/Ctrl + Enter to send)"
              className="resize-none"
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") send();
              }}
            />
            <Button
              onClick={send}
              disabled={pending || !body.trim()}
              className="h-9 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
            >
              <Send className="h-4 w-4" />
              Send
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function ThreadAction({
  icon: Icon,
  label,
  tone,
  disabled,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  tone: "emerald" | "rose" | "slate";
  disabled?: boolean;
  onClick: () => void;
}) {
  const toneClass =
    tone === "emerald"
      ? "hover:bg-emerald-500/12 hover:text-emerald-600 dark:hover:text-emerald-400"
      : tone === "rose"
        ? "hover:bg-rose-500/12 hover:text-rose-600 dark:hover:text-rose-400"
        : "hover:bg-muted/70 hover:text-foreground";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11.5px] font-medium text-muted-foreground transition-colors disabled:opacity-40 disabled:pointer-events-none ${toneClass}`}
    >
      <Icon className="h-3.5 w-3.5" />
      <span className="hidden lg:inline">{label}</span>
    </button>
  );
}
