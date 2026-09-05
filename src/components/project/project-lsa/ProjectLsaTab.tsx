"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { toast } from "sonner";
import {
  Send,
  Phone,
  Inbox,
  CalendarCheck,
  Archive,
  ThumbsUp,
  ThumbsDown,
  Radio,
  CircleDashed,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  listProjectLsaLeads,
  getLsaLeadThread,
  sendLsaManualReply,
  markLsaLead,
  submitLsaLeadFeedback,
  type LsaLeadListItem,
  type LsaThreadMessage,
} from "@/actions/lsa-automation";
import {
  LsaPanel,
  LeadStatusChip,
  LeadAvatar,
  relativeTime,
} from "@/components/lsa/lsa-ui";

const LIST_POLL_MS = 30_000;
const THREAD_POLL_MS = 10_000;

const SOURCE_LABEL: Record<string, string> = {
  LEAD: "Lead",
  AUTO_REPLY: "Auto-reply",
  FOLLOWUP: "Follow-up",
  MANUAL: "You",
};

export function ProjectLsaTab({ projectId }: { projectId: string }) {
  const [leads, setLeads] = useState<LsaLeadListItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const loadList = useCallback(async () => {
    try {
      const rows = await listProjectLsaLeads(projectId);
      setLeads(rows);
      setActiveId((cur) => cur ?? rows[0]?.id ?? null);
      setLoaded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load leads");
      setLoaded(true);
    }
  }, [projectId]);

  // Fetch-on-mount pattern — the "cascading renders" lint rule is a false
  // positive here (see NewAppointmentDialog.tsx for the same precedent).
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    void loadList();
  }, [loadList]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void loadList();
    }, LIST_POLL_MS);
    return () => clearInterval(t);
  }, [loadList]);

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 px-6 py-12 text-center">
        <p className="text-sm font-medium text-destructive">{error}</p>
      </div>
    );
  }

  return (
    <LsaPanel>
      <div className="grid grid-cols-1 md:grid-cols-[300px_1fr] min-h-[520px]">
        {/* Lead list */}
        <div className="flex flex-col border-b border-border/50 md:border-b-0 md:border-r">
          <div className="flex items-center gap-2.5 px-4 h-14 border-b border-border/50 shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25">
              <Inbox className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold leading-tight">LSA leads</p>
              <p className="text-[10.5px] text-muted-foreground tabular-nums leading-tight">
                {leads.length} conversation{leads.length === 1 ? "" : "s"}
              </p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[70vh]">
            {!loaded ? (
              <div className="flex items-center justify-center gap-2 py-16 text-[12px] text-muted-foreground">
                <CircleDashed className="h-4 w-4 animate-spin" />
                Loading…
              </div>
            ) : leads.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-muted/60 ring-1 ring-inset ring-border/60">
                  <Radio className="h-5 w-5 text-muted-foreground" />
                </div>
                <p className="text-[12.5px] text-muted-foreground max-w-[200px]">
                  No LSA leads yet. New message leads land here automatically.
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
                        className={`group relative flex w-full items-center gap-3 px-4 py-3 text-left border-b border-border/25 transition-colors ${
                          active
                            ? "bg-emerald-500/[0.07]"
                            : "hover:bg-muted/30"
                        }`}
                      >
                        <span
                          aria-hidden
                          className={`absolute left-0 top-2 bottom-2 w-[2.5px] rounded-r-full bg-emerald-500 transition-opacity ${
                            active ? "opacity-100" : "opacity-0"
                          }`}
                        />
                        <LeadAvatar id={l.id} name={l.contactName} size={38} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-semibold truncate leading-tight">
                              {l.contactName ?? "Unknown lead"}
                            </span>
                            <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
                              {relativeTime(l.lastMessageAt)}
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center gap-2">
                            <LeadStatusChip status={l.status} />
                            {l.phone && (
                              <span className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground tabular-nums truncate">
                                <Phone className="h-3 w-3 shrink-0" />
                                {l.phone}
                              </span>
                            )}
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

        {/* Thread */}
        {activeId ? (
          <LeadThread
            key={activeId}
            projectId={projectId}
            leadId={activeId}
            onChanged={loadList}
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-muted/60 ring-1 ring-inset ring-border/60">
              <Inbox className="h-5 w-5 text-muted-foreground" />
            </div>
            <p className="text-[13px] text-muted-foreground">
              Select a lead to view the conversation.
            </p>
          </div>
        )}
      </div>
    </LsaPanel>
  );
}

function LeadThread({
  projectId,
  leadId,
  onChanged,
}: {
  projectId: string;
  leadId: string;
  onChanged: () => void;
}) {
  const [lead, setLead] = useState<LsaLeadListItem | null>(null);
  const [messages, setMessages] = useState<LsaThreadMessage[]>([]);
  const [body, setBody] = useState("");
  const [pending, startTransition] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const t = await getLsaLeadThread(projectId, leadId);
    setLead(t.lead);
    setMessages(t.messages);
  }, [projectId, leadId]);

  // Fetch-on-mount pattern — see the loadList effect above for why this is
  // exempted from the "cascading renders" rule.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    void load();
  }, [load]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, THREAD_POLL_MS);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const terminal = lead?.status === "BOOKED" || lead?.status === "ARCHIVED";

  function send() {
    const text = body.trim();
    if (!text) return;
    startTransition(async () => {
      const res = await sendLsaManualReply(projectId, leadId, text);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      setBody("");
      await load();
    });
  }

  function mark(status: "BOOKED" | "ARCHIVED") {
    startTransition(async () => {
      const res = await markLsaLead(projectId, leadId, status);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success(`Marked ${status.toLowerCase()}`);
      await load();
      onChanged();
    });
  }

  function feedback(rating: "GOOD" | "BAD") {
    startTransition(async () => {
      const res = await submitLsaLeadFeedback(projectId, leadId, rating);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success("Feedback sent to Google");
      await load();
    });
  }

  return (
    <div className="flex flex-col max-h-[70vh]">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 h-14 border-b border-border/50 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <LeadAvatar id={leadId} name={lead?.contactName} size={34} />
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold truncate leading-tight">
              {lead?.contactName ?? "Lead"}
            </p>
            {lead?.phone && (
              <p className="text-[10.5px] text-muted-foreground tabular-nums leading-tight">
                {lead.phone}
              </p>
            )}
          </div>
          {lead && (
            <div className="ml-1 hidden sm:block">
              <LeadStatusChip status={lead.status} />
            </div>
          )}
        </div>
        <div className="flex items-center gap-1">
          <ThreadAction
            icon={CalendarCheck}
            label="Booked"
            tone="emerald"
            disabled={pending || terminal}
            onClick={() => mark("BOOKED")}
          />
          <ThreadAction
            icon={Archive}
            label="Archive"
            tone="slate"
            disabled={pending || terminal}
            onClick={() => mark("ARCHIVED")}
          />
          <span className="mx-1 h-5 w-px bg-border/60" />
          <ThreadAction
            icon={ThumbsUp}
            label="Rate good"
            tone="emerald"
            disabled={pending || lead?.feedbackSubmitted}
            onClick={() => feedback("GOOD")}
          />
          <ThreadAction
            icon={ThumbsDown}
            label="Rate bad"
            tone="rose"
            disabled={pending || lead?.feedbackSubmitted}
            onClick={() => feedback("BAD")}
          />
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {messages.length === 0 && (
          <div className="flex items-center justify-center py-12 text-[12px] text-muted-foreground">
            No messages yet.
          </div>
        )}
        {messages.map((m) => {
          const outbound = m.direction === "OUTBOUND";
          return (
            <div
              key={m.id}
              className={`flex flex-col gap-1 ${outbound ? "items-end" : "items-start"}`}
            >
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
                <span className="font-medium">
                  {SOURCE_LABEL[m.source] ?? m.source}
                </span>
                <span aria-hidden>·</span>
                <span className="tabular-nums">{relativeTime(m.sentAt)}</span>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {/* Composer */}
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
