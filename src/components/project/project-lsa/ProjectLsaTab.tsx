"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  listProjectLsaLeads, getLsaLeadThread, sendLsaManualReply, markLsaLead, submitLsaLeadFeedback,
  type LsaLeadListItem, type LsaThreadMessage,
} from "@/actions/lsa-automation";

const LIST_POLL_MS = 30_000;
const THREAD_POLL_MS = 10_000;

export function ProjectLsaTab({ projectId }: { projectId: string }) {
  const [leads, setLeads] = useState<LsaLeadListItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    try {
      const rows = await listProjectLsaLeads(projectId);
      setLeads(rows);
      setActiveId((cur) => cur ?? rows[0]?.id ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load leads");
    }
  }, [projectId]);

  // Fetch-on-mount pattern — the "cascading renders" lint rule is a false
  // positive here (see NewAppointmentDialog.tsx for the same precedent).
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => { void loadList(); }, [loadList]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") void loadList(); }, LIST_POLL_MS);
    return () => clearInterval(t);
  }, [loadList]);

  if (error) return <div className="p-6 text-sm text-destructive">{error}</div>;

  return (
    <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-0 border border-border/60 rounded-xl overflow-hidden min-h-[480px]">
      <div className="border-r border-border/60 overflow-y-auto max-h-[70vh]">
        {leads.map((l) => (
          <button key={l.id} onClick={() => setActiveId(l.id)}
            className={`w-full text-left p-3 border-b border-border/40 ${activeId === l.id ? "bg-muted/60" : ""}`}>
            <div className="font-medium text-sm">{l.contactName ?? "Unknown"}</div>
            <div className="text-xs text-muted-foreground">{l.phone ?? "no phone"} · {l.status}</div>
          </button>
        ))}
        {leads.length === 0 && <div className="p-6 text-center text-sm text-muted-foreground">No LSA leads yet.</div>}
      </div>
      {activeId ? <LeadThread projectId={projectId} leadId={activeId} onChanged={loadList} /> : <div className="p-6 text-sm text-muted-foreground">Select a lead.</div>}
    </div>
  );
}

function LeadThread({ projectId, leadId, onChanged }: { projectId: string; leadId: string; onChanged: () => void }) {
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
  useEffect(() => { void load(); }, [load]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, THREAD_POLL_MS);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => { endRef.current?.scrollIntoView(); }, [messages.length]);

  function send() {
    const text = body.trim();
    if (!text) return;
    startTransition(async () => {
      const res = await sendLsaManualReply(projectId, leadId, text);
      if ("error" in res) { toast.error(res.error); return; }
      setBody("");
      await load();
    });
  }

  function mark(status: "BOOKED" | "ARCHIVED") {
    startTransition(async () => {
      const res = await markLsaLead(projectId, leadId, status);
      if ("error" in res) { toast.error(res.error); return; }
      toast.success(`Marked ${status.toLowerCase()}`);
      await load(); onChanged();
    });
  }

  function feedback(rating: "GOOD" | "BAD") {
    startTransition(async () => {
      const res = await submitLsaLeadFeedback(projectId, leadId, rating);
      if ("error" in res) { toast.error(res.error); return; }
      toast.success("Feedback submitted to Google");
      await load();
    });
  }

  return (
    <div className="flex flex-col max-h-[70vh]">
      <div className="flex items-center justify-between p-3 border-b border-border/60">
        <div className="text-sm font-medium">{lead?.contactName ?? "Lead"} <span className="text-xs text-muted-foreground">· {lead?.status}</span></div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={pending} onClick={() => mark("BOOKED")}>Booked</Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => mark("ARCHIVED")}>Archive</Button>
          <Button size="sm" variant="outline" disabled={pending || lead?.feedbackSubmitted} onClick={() => feedback("GOOD")}>Rate good</Button>
          <Button size="sm" variant="outline" disabled={pending || lead?.feedbackSubmitted} onClick={() => feedback("BAD")}>Rate bad</Button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {messages.map((m) => (
          <div key={m.id} className={`max-w-[75%] rounded-lg px-3 py-2 text-sm ${m.direction === "OUTBOUND" ? "ml-auto bg-primary/15" : "bg-muted"}`}>
            <div>{m.body}</div>
            <div className="text-[10px] text-muted-foreground mt-1">{m.source.toLowerCase()} · {new Date(m.sentAt).toLocaleString()}</div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="p-3 border-t border-border/60 flex gap-2">
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={2} placeholder="Type a reply…"
          onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") send(); }} />
        <Button onClick={send} disabled={pending}>Send</Button>
      </div>
    </div>
  );
}
