"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, ChevronRight, ExternalLink, Loader2, Mail, RefreshCw, Send, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  discardEmailReply,
  getTaskEmailReplies,
  requestEmailReplyDraft,
  sendEmailReplyAction,
  type EmailReplyView,
} from "@/actions/email-replies";

type State = Extract<Awaited<ReturnType<typeof getTaskEmailReplies>>, { ok: true }>;

const list = (s: string) =>
  s
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
const ago = (iso: string) => formatDistanceToNow(new Date(iso), { addSuffix: true });

/**
 * Team-only "Reply" tab on an email task: the agent's draft reply to the client,
 * editable, sent from MagnetOS into the client's Gmail thread. Nothing is sent
 * until someone clicks Send reply.
 */
export function EmailReplyPanel({ taskId }: { taskId: string }) {
  const [data, setData] = useState<State | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({ to: "", cc: "", subject: "", body: "" });
  const [formFor, setFormFor] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [askNote, setAskNote] = useState(false);
  const [newer, setNewer] = useState<{ from: string; date: string } | null>(null);
  const [openSent, setOpenSent] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const load = useCallback(async () => {
    const r = await getTaskEmailReplies(taskId);
    if (!r.ok) return setLoadError(r.error);
    setLoadError(null);
    setData(r);
    const a = r.active;
    if (a && a.status === "READY") {
      setFormFor((prev) => {
        if (prev !== a.id) setForm({ to: a.to.join(", "), cc: a.cc.join(", "), subject: a.subject, body: a.body });
        return a.id;
      });
    }
  }, [taskId]);

  useEffect(() => {
    let live = true;
    getTaskEmailReplies(taskId).then((r) => {
      if (!live) return;
      if (!r.ok) return setLoadError(r.error);
      setData(r);
      const a = r.active;
      if (a && a.status === "READY") {
        setForm({ to: a.to.join(", "), cc: a.cc.join(", "), subject: a.subject, body: a.body });
        setFormFor(a.id);
      }
    });
    return () => {
      live = false;
    };
  }, [taskId]);

  // Poll while the agent is drafting or a send is in flight.
  const waiting = data?.active?.status === "DRAFTING" || data?.active?.status === "SENDING";
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [waiting, load]);

  const draft = (withNote?: string) =>
    start(async () => {
      const r = await requestEmailReplyDraft(taskId, withNote?.trim() || undefined);
      if (!r.ok) return void toast.error(r.error);
      setAskNote(false);
      setNote("");
      setNewer(null);
      toast.success("Drafting a reply. It usually takes a minute or two.");
      await load();
    });

  const send = (active: EmailReplyView, force = false) =>
    start(async () => {
      const r = await sendEmailReplyAction(
        active.id,
        { to: list(form.to), cc: list(form.cc), subject: form.subject, body: form.body },
        { force }
      );
      if (r.ok) {
        setNewer(null);
        toast.success("Reply sent");
        return void (await load());
      }
      if ("code" in r && r.code === "NEWER_MESSAGE" && r.newer) return void setNewer(r.newer);
      toast.error(r.error);
      await load();
    });

  const discard = (active: EmailReplyView) =>
    start(async () => {
      const r = await discardEmailReply(active.id);
      if (!r.ok) return void toast.error(r.error);
      setNewer(null);
      await load();
    });

  if (loadError) return <p className="text-[12.5px] text-muted-foreground">{loadError}</p>;
  if (!data)
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      </div>
    );
  if (!data.eligible)
    return <p className="text-[12.5px] text-muted-foreground">Replies are only drafted for client email tasks.</p>;

  const active = data.active;
  const noteBox = (
    <div className="space-y-2">
      <Textarea
        autoFocus
        rows={3}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Optional: what should change? e.g. shorter, say we'll finish Friday"
        className="text-[12.5px]"
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" className="h-8" onClick={() => setAskNote(false)} disabled={busy}>
          Cancel
        </Button>
        <Button size="sm" className="h-8 gap-1.5" onClick={() => draft(note)} disabled={busy}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          Draft again
        </Button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/12 ring-1 ring-inset ring-primary/20">
          <Mail className="h-3.5 w-3.5 text-primary" />
        </span>
        <div className="min-w-0">
          <p className="text-[13px] font-semibold leading-tight">Email reply</p>
          <p className="text-[11px] text-muted-foreground">Team only · sent from info@ in the client&apos;s thread</p>
        </div>
        {data.gmailUrl && (
          <a
            href={data.gmailUrl}
            target="_blank"
            rel="noreferrer"
            className="ml-auto inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
          >
            Gmail <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      {!data.readScope && (
        <p className="text-[11.5px] text-muted-foreground">
          {data.readReason === "no_scope"
            ? "Reading email isn't enabled, so drafts use the email excerpt on this task."
            : "Drafts use the email excerpt on this task. The Gmail thread couldn't be read."}
        </p>
      )}

      {data.newClientMessage && (
        <div className="space-y-2 rounded-xl bg-sky-500/10 p-3 ring-1 ring-inset ring-sky-500/25">
          <p className="text-[12.5px]">
            <span className="font-semibold">New message from the client</span>{" "}
            <span className="text-muted-foreground">
              ({data.newClientMessage.from}, {ago(data.newClientMessage.date)})
            </span>
          </p>
          <Button size="sm" className="h-8 gap-1.5" onClick={() => draft()} disabled={busy}>
            <Sparkles className="h-3.5 w-3.5" /> Draft reply
          </Button>
        </div>
      )}

      {active?.status === "DRAFTING" && (
        <p className="flex items-center gap-2 rounded-xl bg-primary/8 px-3 py-2.5 text-[12.5px] text-primary ring-1 ring-inset ring-primary/20">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          Drafting a reply. It waits its turn behind the other agents, usually a minute or two.
        </p>
      )}

      {active?.status === "SENDING" && (
        <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Sending…
        </p>
      )}

      {active?.status === "FAILED" && (
        <div className="space-y-2 rounded-xl bg-rose-500/10 p-3 ring-1 ring-inset ring-rose-500/25">
          <p className="flex items-start gap-1.5 text-[12.5px] text-rose-700 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {active.error ?? "Couldn't draft yet, try again."}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => draft(active.note ?? undefined)} disabled={busy}>
              <RefreshCw className="h-3.5 w-3.5" /> Try again
            </Button>
            <Button size="sm" variant="ghost" className="h-8" onClick={() => discard(active)} disabled={busy}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {active?.status === "READY" && formFor === active.id && (
        <div className="space-y-3">
          {active.flags.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 p-3 ring-1 ring-inset ring-amber-500/25">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                Check before sending
              </p>
              <ul className="list-disc space-y-0.5 pl-4 text-[12.5px]">
                {active.flags.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="er-to" className="text-[11.5px] text-muted-foreground">
              To
            </Label>
            <Input id="er-to" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} className="h-8 text-[12.5px]" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="er-cc" className="text-[11.5px] text-muted-foreground">
              CC
            </Label>
            <Input id="er-cc" value={form.cc} onChange={(e) => setForm({ ...form, cc: e.target.value })} className="h-8 text-[12.5px]" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="er-subject" className="text-[11.5px] text-muted-foreground">
              Subject
            </Label>
            <Input
              id="er-subject"
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value })}
              className="h-8 text-[12.5px]"
            />
          </div>
          <Textarea
            aria-label="Reply"
            rows={12}
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
            className="text-[13px] leading-relaxed"
          />
          {active.error && <p className="text-[12px] text-rose-700 dark:text-rose-300">{active.error}</p>}

          {newer && (
            <div className="space-y-2 rounded-xl bg-amber-500/10 p-3 ring-1 ring-inset ring-amber-500/25">
              <p className="text-[12.5px]">
                The thread has a newer message ({newer.from}, {ago(newer.date)}). Someone may have answered already.
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" className="h-8" onClick={() => draft()} disabled={busy}>
                  Draft again
                </Button>
                <Button size="sm" className="h-8" onClick={() => send(active, true)} disabled={busy}>
                  Send anyway
                </Button>
              </div>
            </div>
          )}

          {askNote ? (
            noteBox
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                className="h-8 gap-1.5"
                onClick={() => send(active)}
                disabled={busy || !data.gmailConfigured || !form.body.trim() || list(form.to).length === 0}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Send reply
              </Button>
              <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => setAskNote(true)} disabled={busy}>
                <Sparkles className="h-3.5 w-3.5" /> Draft again
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto h-8 gap-1.5 text-muted-foreground"
                onClick={() => discard(active)}
                disabled={busy}
              >
                <Trash2 className="h-3.5 w-3.5" /> Discard
              </Button>
            </div>
          )}
          {!data.gmailConfigured && (
            <p className="text-[11.5px] text-muted-foreground">Sending email isn&apos;t set up in the app.</p>
          )}
        </div>
      )}

      {!active && !data.newClientMessage && (
        <div className="space-y-2 rounded-xl border border-dashed border-border/70 p-4 text-center">
          <p className="text-[12.5px] text-muted-foreground">No draft yet.</p>
          {askNote ? (
            <div className="text-left">{noteBox}</div>
          ) : (
            <Button size="sm" className="h-8 gap-1.5" onClick={() => setAskNote(true)} disabled={busy}>
              <Sparkles className="h-3.5 w-3.5" /> Draft reply
            </Button>
          )}
        </div>
      )}

      {data.sent.length > 0 && (
        <div className="space-y-1.5 border-t border-border/60 pt-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Sent</p>
          {[...data.sent].reverse().map((s) => (
            <div key={s.id} className="rounded-lg border border-border/60">
              <button
                type="button"
                onClick={() => setOpenSent(openSent === s.id ? null : s.id)}
                className="flex w-full items-center gap-1.5 px-2.5 py-2 text-left text-[12px]"
              >
                <ChevronRight className={`h-3.5 w-3.5 shrink-0 transition-transform ${openSent === s.id ? "rotate-90" : ""}`} />
                <span className="font-medium">{s.sentByName ?? "Someone"}</span>
                <span className="text-muted-foreground">· {s.sentAt ? ago(s.sentAt) : ""}</span>
              </button>
              {openSent === s.id && (
                <div className="space-y-1 border-t border-border/60 px-2.5 py-2 text-[12px]">
                  <p className="text-muted-foreground">To {s.to.join(", ")}{s.cc.length ? ` · CC ${s.cc.join(", ")}` : ""}</p>
                  <p className="whitespace-pre-wrap">{s.body}</p>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
