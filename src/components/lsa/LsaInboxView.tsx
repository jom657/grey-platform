"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Inbox, Phone, Radio, CircleDashed, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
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

export function LsaInboxView({
  loadLeads,
  loadThread,
  onRefresh,
}: {
  loadLeads: () => Promise<LsaLeadListItem[]>;
  loadThread: (leadId: string) => Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }>;
  onRefresh?: () => Promise<
    { ok: true; leads?: number; withMessages?: number } | { error: string }
  >;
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
        <ThreadPane key={activeId} leadId={activeId} loadThread={loadThread} />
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
}: {
  leadId: string;
  loadThread: (leadId: string) => Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }>;
}) {
  const [lead, setLead] = useState<LsaLeadListItem | null>(null);
  const [messages, setMessages] = useState<LsaThreadMessage[]>([]);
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

  return (
    <div className="flex flex-col max-h-[70vh]">
      <div className="flex items-center gap-2.5 px-4 h-12 border-b border-border/50 shrink-0">
        <LeadAvatar id={leadId} name={leadTitle(lead?.contactName, lead?.serviceId)} size={30} />
        <p className="text-[13px] font-semibold truncate">
          {leadTitle(lead?.contactName, lead?.serviceId)}
        </p>
        {lead && <LeadStatusChip status={lead.status} />}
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
    </div>
  );
}
