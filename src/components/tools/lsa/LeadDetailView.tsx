"use client";

import { useState, useTransition, type ComponentType, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  Send,
  CheckCircle2,
  Archive,
  RotateCcw,
  Sparkles,
  Wrench,
  Hash,
  Clock,
  MessagesSquare,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { LsaPanel, LeadStatusChip, formatMessageDate } from "@/components/lsa/lsa-ui";
import {
  sendClientLsaReply,
  markClientLsaLead,
  submitClientLsaRating,
  dismissClientLsaProposal,
  type LsaLeadDetail,
} from "@/actions/lsa-automation";

function MetaCell({
  icon: Icon,
  label,
  children,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl bg-muted/40 px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
        <Icon className="h-3 w-3" />
        {label}
      </div>
      <div className="mt-1 text-[12.5px] font-medium">{children}</div>
    </div>
  );
}

export function LeadDetailView({
  lsaCustomerId,
  businessName,
  detail,
}: {
  lsaCustomerId: string;
  businessName: string;
  detail: LsaLeadDetail;
}) {
  const [reply, setReply] = useState("");
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function run(
    fn: () => Promise<{ ok: true } | { error: string }>,
    okMsg: string,
    after?: () => void
  ) {
    startTransition(async () => {
      const res = await fn();
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success(okMsg);
      after?.();
      router.refresh();
    });
  }

  function send() {
    const text = reply.trim();
    if (!text) return;
    run(() => sendClientLsaReply(lsaCustomerId, detail.id, text), "Reply sent", () =>
      setReply("")
    );
  }

  const bad = detail.rating === "BAD";
  const closed = detail.status === "BOOKED" || detail.status === "ARCHIVED";

  return (
    <div className="space-y-5 animate-in fade-in-50 duration-300">
      <Link
        href={`/tools/lsa/${lsaCustomerId}`}
        className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {businessName} · leads
      </Link>

      <div className="grid gap-5 lg:grid-cols-[340px_1fr] items-start">
        {/* ── Info panel ─────────────────────────────────────────── */}
        <LsaPanel className="p-5 lg:sticky lg:top-6">
          <p className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-emerald-600 dark:text-emerald-400">
            <Wrench className="h-3 w-3" />
            Lead
          </p>
          <h2 className="mt-1.5 text-[19px] font-bold tracking-tight leading-snug">
            {detail.service ?? "LSA lead"}
          </h2>
          <div className="mt-2 flex items-center gap-2">
            <LeadStatusChip status={detail.status} />
            <span className="text-[11.5px] text-muted-foreground">
              {formatMessageDate(detail.leadCreatedAt ?? detail.lastMessageAt)}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <MetaCell icon={MessagesSquare} label="Type">
              Message
            </MetaCell>
            <MetaCell icon={Hash} label="Lead ID">
              <span className="tabular-nums">{detail.googleLeadId}</span>
            </MetaCell>
          </div>

          {/* Rating */}
          <div className="mt-2 rounded-xl bg-muted/40 px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
              <Sparkles className="h-3 w-3" />
              Rating
            </div>
            {detail.feedbackSubmitted && detail.rating ? (
              <p
                className={`mt-1 text-[12.5px] font-semibold ${
                  bad
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                Submitted · {detail.rating}
                {bad && detail.reasonCategory ? ` · ${detail.reasonCategory}` : ""}
              </p>
            ) : (
              <p className="mt-1 text-[12.5px] text-muted-foreground/70">Not rated</p>
            )}
          </div>

          {/* Pending AI proposal */}
          {!detail.feedbackSubmitted && detail.ratingProposal && (
            <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] p-3">
              <p className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">
                <Sparkles className="h-3 w-3" />
                AI proposal
              </p>
              <p className="mt-1 text-[12.5px] font-semibold">
                {detail.ratingProposal}
                {detail.reasonCategory ? ` · ${detail.reasonCategory}` : ""}
                {detail.confidence != null ? (
                  <span className="text-muted-foreground font-normal">
                    {" "}
                    · {detail.confidence}%
                  </span>
                ) : null}
              </p>
              {detail.rationale && (
                <p className="mt-1 text-[11.5px] text-muted-foreground leading-relaxed">
                  {detail.rationale}
                </p>
              )}
              <div className="mt-2.5 flex gap-2">
                <Button
                  size="sm"
                  onClick={() =>
                    run(
                      () => submitClientLsaRating(lsaCustomerId, detail.id),
                      "Rating submitted to Google"
                    )
                  }
                  disabled={pending}
                  className="h-8 bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  Submit to Google
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8"
                  onClick={() =>
                    run(
                      () => dismissClientLsaProposal(lsaCustomerId, detail.id),
                      "Proposal dismissed"
                    )
                  }
                  disabled={pending}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          {/* Status actions */}
          <div className="mt-4 pt-4 border-t border-border/40">
            <p className="text-[11px] text-muted-foreground mb-2">
              Mark this lead{" "}
              <span className="text-muted-foreground/70">(internal — not sent to Google)</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5"
                disabled={pending || detail.status === "BOOKED"}
                onClick={() =>
                  run(() => markClientLsaLead(lsaCustomerId, detail.id, "BOOKED"), "Marked booked")
                }
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Booked
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5"
                disabled={pending || detail.status === "ARCHIVED"}
                onClick={() =>
                  run(
                    () => markClientLsaLead(lsaCustomerId, detail.id, "ARCHIVED"),
                    "Marked archived"
                  )
                }
              >
                <Archive className="h-3.5 w-3.5" />
                Archive
              </Button>
              {closed && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 gap-1.5"
                  disabled={pending}
                  onClick={() =>
                    run(() => markClientLsaLead(lsaCustomerId, detail.id, "NEW"), "Reopened")
                  }
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reopen
                </Button>
              )}
            </div>
          </div>
        </LsaPanel>

        {/* ── Conversation ───────────────────────────────────────── */}
        <LsaPanel className="flex flex-col overflow-hidden">
          <div className="flex items-center gap-2 px-5 py-3.5 border-b border-border/40">
            <MessagesSquare className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="text-[13px] font-semibold tracking-tight">Conversation</h3>
            <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
              {detail.messages.length} message
              {detail.messages.length === 1 ? "" : "s"}
            </span>
          </div>

          <div className="max-h-[calc(100vh-320px)] min-h-[240px] overflow-y-auto px-5 py-5 space-y-4">
            {detail.messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
                <MessagesSquare className="h-6 w-6 text-muted-foreground/40" />
                <p className="text-[12.5px] text-muted-foreground">No messages yet.</p>
              </div>
            ) : (
              detail.messages.map((m, i) => {
                const inbound = m.direction === "INBOUND";
                const prev = detail.messages[i - 1];
                const newRun = !prev || prev.direction !== m.direction;
                const sender = inbound
                  ? "Customer"
                  : m.source === "AUTO_REPLY"
                    ? "Auto-reply"
                    : m.source === "FOLLOWUP"
                      ? "Follow-up"
                      : "You";
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${inbound ? "items-start" : "items-end"} ${
                      newRun ? "mt-1" : "-mt-2"
                    }`}
                  >
                    {newRun && (
                      <span className="mb-1 px-1 text-[10.5px] font-medium text-muted-foreground">
                        {sender}
                      </span>
                    )}
                    <div
                      className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 shadow-sm ${
                        inbound
                          ? "bg-muted/70 rounded-tl-md"
                          : "bg-emerald-500/15 ring-1 ring-inset ring-emerald-500/20 rounded-tr-md"
                      }`}
                    >
                      <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                        {m.body}
                      </p>
                      <p className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground tabular-nums">
                        <Clock className="h-2.5 w-2.5" />
                        {formatMessageDate(m.sentAt)}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Composer */}
          <div className="border-t border-border/40 p-3">
            <div className="flex items-end gap-2">
              <Textarea
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    send();
                  }
                }}
                rows={2}
                placeholder="Type a reply…  (⌘/Ctrl + Enter to send)"
                className="resize-none"
              />
              <Button
                onClick={send}
                disabled={pending || !reply.trim()}
                className="h-[42px] gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </Button>
            </div>
            <p className="mt-1.5 text-[10.5px] text-muted-foreground">
              Replies go to the customer on {businessName}&apos;s behalf and stop the auto
              follow-up sequence.
            </p>
          </div>
        </LsaPanel>
      </div>
    </div>
  );
}
