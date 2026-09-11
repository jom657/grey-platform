"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Send, CheckCircle2, Archive, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  LsaPanel,
  LeadStatusChip,
  formatMessageDate,
} from "@/components/lsa/lsa-ui";
import {
  sendClientLsaReply,
  markClientLsaLead,
  submitClientLsaRating,
  dismissClientLsaProposal,
  type LsaLeadDetail,
} from "@/actions/lsa-automation";

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 border-b border-border/40 last:border-0">
      <span className="text-[11.5px] text-muted-foreground shrink-0">{label}</span>
      <span className="text-[12.5px] text-right min-w-0">{children}</span>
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

  function send() {
    const text = reply.trim();
    if (!text) return;
    startTransition(async () => {
      const res = await sendClientLsaReply(lsaCustomerId, detail.id, text);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      setReply("");
      toast.success("Reply sent");
      router.refresh();
    });
  }

  function mark(status: "NEW" | "BOOKED" | "ARCHIVED") {
    startTransition(async () => {
      const res = await markClientLsaLead(lsaCustomerId, detail.id, status);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success(`Marked ${status.toLowerCase()}`);
      router.refresh();
    });
  }

  function submitRating() {
    startTransition(async () => {
      const res = await submitClientLsaRating(lsaCustomerId, detail.id);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success("Rating submitted to Google");
      router.refresh();
    });
  }

  function dismissRating() {
    startTransition(async () => {
      const res = await dismissClientLsaProposal(lsaCustomerId, detail.id);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success("Proposal dismissed");
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <Link
        href={`/tools/lsa/${lsaCustomerId}`}
        className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {businessName} · leads
      </Link>

      <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
        {/* Info panel */}
        <LsaPanel className="p-5 h-fit">
          <h3 className="text-[13px] font-semibold tracking-tight mb-3">
            Lead summary
          </h3>
          <div className="space-y-0">
            <InfoRow label="Service">
              {detail.service ?? "—"}
            </InfoRow>
            <InfoRow label="Type">Message</InfoRow>
            <InfoRow label="Received">
              {formatMessageDate(detail.leadCreatedAt ?? detail.lastMessageAt)}
            </InfoRow>
            <InfoRow label="LSA Lead ID">
              <span className="tabular-nums text-muted-foreground">
                {detail.googleLeadId}
              </span>
            </InfoRow>
            <InfoRow label="Status">
              <LeadStatusChip status={detail.status} />
            </InfoRow>
            <InfoRow label="Rating">
              {detail.feedbackSubmitted && detail.rating ? (
                <span
                  className={
                    detail.rating === "BAD"
                      ? "text-rose-600 dark:text-rose-400 font-medium"
                      : "text-emerald-600 dark:text-emerald-400 font-medium"
                  }
                >
                  {detail.rating}
                  {detail.rating === "BAD" && detail.reasonCategory
                    ? ` · ${detail.reasonCategory}`
                    : ""}
                </span>
              ) : (
                <span className="text-muted-foreground/60">Not rated</span>
              )}
            </InfoRow>
          </div>

          {/* Pending Auto-Rate proposal */}
          {!detail.feedbackSubmitted && detail.ratingProposal && (
            <div className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400 mb-1">
                AI proposal
              </p>
              <p className="text-[12.5px] font-medium">
                {detail.ratingProposal}
                {detail.reasonCategory ? ` · ${detail.reasonCategory}` : ""}
                {detail.confidence != null ? ` · ${detail.confidence}%` : ""}
              </p>
              {detail.rationale && (
                <p className="text-[12px] text-muted-foreground mt-1">
                  {detail.rationale}
                </p>
              )}
              <div className="flex gap-2 mt-2.5">
                <Button
                  size="sm"
                  onClick={submitRating}
                  disabled={pending}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  Submit to Google
                </Button>
                <Button size="sm" variant="outline" onClick={dismissRating} disabled={pending}>
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          {/* Status actions */}
          <div className="mt-4">
            <p className="text-[11px] text-muted-foreground mb-2">
              Mark this lead (internal only — not sent to Google):
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={pending || detail.status === "BOOKED"}
                onClick={() => mark("BOOKED")}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Booked
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={pending || detail.status === "ARCHIVED"}
                onClick={() => mark("ARCHIVED")}
              >
                <Archive className="h-3.5 w-3.5" />
                Archive
              </Button>
              {(detail.status === "BOOKED" || detail.status === "ARCHIVED") && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="gap-1.5"
                  disabled={pending}
                  onClick={() => mark("NEW")}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reopen
                </Button>
              )}
            </div>
          </div>
        </LsaPanel>

        {/* Thread */}
        <LsaPanel className="flex flex-col min-h-[420px]">
          <div className="px-5 py-3.5 border-b border-border/40">
            <h3 className="text-[13px] font-semibold tracking-tight">Messages</h3>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
            {detail.messages.length === 0 ? (
              <p className="text-[12.5px] text-muted-foreground text-center py-12">
                No messages yet.
              </p>
            ) : (
              detail.messages.map((m) => {
                const inbound = m.direction === "INBOUND";
                return (
                  <div
                    key={m.id}
                    className={`flex ${inbound ? "justify-start" : "justify-end"}`}
                  >
                    <div
                      className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 ${
                        inbound
                          ? "bg-muted/60 rounded-tl-sm"
                          : "bg-emerald-500/15 ring-1 ring-inset ring-emerald-500/20 rounded-tr-sm"
                      }`}
                    >
                      <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                        {m.body}
                      </p>
                      <p className="text-[10.5px] text-muted-foreground mt-1 tabular-nums">
                        {inbound ? "Customer" : m.source === "AUTO_REPLY" ? "Auto-reply" : m.source === "FOLLOWUP" ? "Follow-up" : "You"}
                        {" · "}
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
                placeholder="Type a reply… (⌘/Ctrl+Enter to send)"
                className="resize-none"
              />
              <Button
                onClick={send}
                disabled={pending || !reply.trim()}
                className="gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </Button>
            </div>
            <p className="text-[10.5px] text-muted-foreground mt-1.5">
              Replies go to the customer on {businessName}&apos;s behalf and stop the
              auto follow-up sequence.
            </p>
          </div>
        </LsaPanel>
      </div>
    </div>
  );
}
