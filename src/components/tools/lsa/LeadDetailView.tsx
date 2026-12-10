"use client";

import { useState, useTransition, type ReactNode } from "react";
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
  MessagesSquare,
  Phone,
  Download,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { LsaPanel, LeadStatusChip, formatMessageDate } from "@/components/lsa/lsa-ui";
import type { LsaLeadDetail } from "@/actions/lsa-automation";
import type { LsaActionResult, LsaLeadActions } from "./lsa-lead-actions";

/** One even label / value row in the details column. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-border/40 last:border-0">
      <span className="text-[11.5px] text-muted-foreground shrink-0">{label}</span>
      <span className="text-[12.5px] font-medium text-right min-w-0 truncate">
        {children}
      </span>
    </div>
  );
}

function PanelHeader({ children }: { children: ReactNode }) {
  return (
    <div className="px-5 py-3.5 border-b border-border/40">
      <h3 className="text-[13px] font-semibold tracking-tight">{children}</h3>
    </div>
  );
}

/** Message body with a See more / See less toggle for long text (call
 *  transcripts especially) so one long message can't dominate the thread. */
const CLAMP_CHARS = 420;
function MessageText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > CLAMP_CHARS;
  const shown = !long || open ? text : `${text.slice(0, CLAMP_CHARS).trimEnd()}…`;
  return (
    <>
      <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">{shown}</p>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="mt-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
        >
          {open ? "See less" : "See more"}
        </button>
      )}
    </>
  );
}

export function LeadDetailView({
  lsaCustomerId,
  businessName,
  detail,
  actions,
  basePath,
  readOnly = false,
}: {
  lsaCustomerId: string;
  businessName: string;
  detail: LsaLeadDetail;
  /** Bound to this account: the team's actions or the agency portal's. */
  actions: LsaLeadActions;
  /** `/tools/lsa` (team) or `/portal/tools/lsa` (agency portal). */
  basePath: string;
  /** A read-only viewer sees the lead but no buttons that change it. */
  readOnly?: boolean;
}) {
  const [reply, setReply] = useState("");
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const { transcribeCall, archiveCall, pushStatus } = actions;

  function run(
    fn: () => Promise<LsaActionResult>,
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
    run(() => actions.reply(detail.id, text), "Reply sent", () =>
      setReply("")
    );
  }

  const bad = detail.rating === "BAD";
  const closed = detail.status === "BOOKED" || detail.status === "ARCHIVED";
  const isCall = detail.leadType === "PHONE_CALL";
  // Lead-status actions (Booked / Archive / Reopen) are disabled for now —
  // the Google status sync isn't live yet, so don't let users click them.
  const leadStatusDisabled = true;
  const titleCase = (s: string) =>
    s.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  const creditLabel = detail.creditState ? titleCase(detail.creditState) : null;
  const googleStatusLabel = detail.googleStatus ? titleCase(detail.googleStatus) : null;

  return (
    <div className="space-y-5 animate-in fade-in-50 duration-300">
      <Link
        href={`${basePath}/${lsaCustomerId}`}
        className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {businessName} · leads
      </Link>

      {detail.callSummary && (
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-4 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-emerald-700 dark:text-emerald-400">
              <Sparkles className="h-3.5 w-3.5" />
              Call summary
            </span>
            {detail.callCategory && (
              <span className="inline-flex rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25">
                {detail.callCategory.replace(/_/g, " ")}
              </span>
            )}
          </div>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-foreground/90">
            {detail.callSummary}
          </p>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)] lg:items-stretch">
        {/* ── Left rail: Lead details, then Manage (natural height) ─ */}
        <div className="space-y-5">
          <LsaPanel className="flex flex-col overflow-hidden">
            <PanelHeader>Lead details</PanelHeader>
            <div className="flex flex-col">
              <Row label="Company">{businessName}</Row>
              {detail.contactName && <Row label="Customer">{detail.contactName}</Row>}
              {detail.phone && (
                <Row label="Phone">
                  <a
                    href={`tel:${detail.phone}`}
                    className="text-emerald-600 dark:text-emerald-400 hover:underline tabular-nums"
                  >
                    {detail.phone}
                  </a>
                </Row>
              )}
              <Row label="Service">{detail.service ?? "—"}</Row>
              {detail.category && <Row label="Business category">{detail.category}</Row>}
              <Row label="Type">{isCall ? "Call" : "Message"}</Row>
              <Row label="Received">
                {formatMessageDate(detail.leadCreatedAt ?? detail.lastMessageAt)}
              </Row>
              <Row label="LSA Lead ID">
                <span className="tabular-nums text-muted-foreground">
                  {detail.googleLeadId}
                </span>
              </Row>
              <Row label="Status">
                <LeadStatusChip status={detail.status} />
              </Row>
              {googleStatusLabel && (
                <Row label="Google status">
                  <span className="text-muted-foreground">{googleStatusLabel}</span>
                </Row>
              )}
              <Row label="Charge">
                {detail.leadCharged === true ? (
                  <span className="text-foreground">Charged</span>
                ) : detail.leadCharged === false ? (
                  <span className="text-muted-foreground/70">Not charged</span>
                ) : (
                  <span className="text-muted-foreground/60">—</span>
                )}
              </Row>
              {creditLabel && <Row label="Credit">{creditLabel}</Row>}
              <Row label="Rate status">
                {detail.feedbackSubmitted && detail.rating ? (
                  <span
                    className={
                      bad
                        ? "text-rose-600 dark:text-rose-400 font-semibold"
                        : "text-emerald-600 dark:text-emerald-400 font-semibold"
                    }
                  >
                    {detail.rating}
                    {bad && detail.reasonCategory ? ` · ${detail.reasonCategory}` : ""}
                  </span>
                ) : (
                  <span className="text-muted-foreground/60">Not rated</span>
                )}
              </Row>
            </div>
          </LsaPanel>

          <LsaPanel className="flex flex-col overflow-hidden">
            <PanelHeader>Manage</PanelHeader>
            <div className="p-4 space-y-4">
              {/* Rating */}
              <div>
                <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  <Sparkles className="h-3 w-3" />
                  Rating
                </p>
                {detail.feedbackSubmitted && detail.rating ? (
                  <p
                    className={`mt-1.5 text-[12.5px] font-semibold ${
                      bad
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-emerald-600 dark:text-emerald-400"
                    }`}
                  >
                    Submitted to Google · {detail.rating}
                  </p>
                ) : detail.ratingProposal ? (
                  <div className="mt-1.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] p-3">
                    <p className="text-[12.5px] font-semibold">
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
                    {readOnly ? null : (
                    <div className="mt-2.5 flex flex-col gap-2">
                      <Button
                        size="sm"
                        onClick={() =>
                          run(
                            () => actions.submitProposal(detail.id),
                            "Rating submitted to Google"
                          )
                        }
                        disabled={pending}
                        className="h-8 w-full bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        Submit to Google
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 w-full"
                        onClick={() =>
                          run(
                            () => actions.dismissProposal(detail.id),
                            "Proposal dismissed"
                          )
                        }
                        disabled={pending}
                      >
                        Dismiss
                      </Button>
                    </div>
                    )}
                  </div>
                ) : (
                  <p className="mt-1.5 text-[12px] text-muted-foreground/70">
                    {transcribeCall ? (
                      <>
                        No AI proposal yet. Run{" "}
                        <span className="font-medium text-muted-foreground">Analyze</span>{" "}
                        from the account&apos;s Auto-Rate dialog.
                      </>
                    ) : (
                      "No rating proposed yet. With Auto-Rate on, ratings are proposed every hour."
                    )}
                  </p>
                )}
              </div>

              {/* Status */}
              <div className="pt-4 border-t border-border/40">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Lead status
                </p>
                <p className="mt-1 text-[10.5px] text-muted-foreground/70">
                  Coming soon — status updates aren&apos;t available yet.
                </p>

                {/* Call-only review-first suggestion (WON→Booked, SPAM→Archive) */}
                {pushStatus &&
                  detail.portalSyncEnabled &&
                  detail.leadType === "PHONE_CALL" &&
                  detail.googleStatusSyncState !== "SYNCED" &&
                  (detail.callCategory === "WON" || detail.callCategory === "SPAM") && (
                    <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2">
                      <span className="text-[12px]">
                        AI suggests:{" "}
                        <strong>
                          {detail.callCategory === "WON" ? "Mark Booked" : "Archive"}
                        </strong>
                      </span>
                      <Button
                        size="sm"
                        className="h-7"
                        disabled={pending || leadStatusDisabled}
                        onClick={() =>
                          run(
                            () =>
                              pushStatus(
                                detail.id,
                                detail.callCategory === "WON" ? "BOOKED" : "ARCHIVE"
                              ),
                            detail.callCategory === "WON"
                              ? "Marked booked in Google"
                              : "Archived in Google"
                          )
                        }
                      >
                        Confirm
                      </Button>
                    </div>
                  )}

                {/* A read-only viewer sees the status, not the buttons (ruling R10). */}
                {readOnly ? null : (
                <div className="mt-2.5 flex flex-col gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 w-full justify-start gap-2"
                    disabled={pending || leadStatusDisabled || detail.status === "BOOKED"}
                    onClick={() =>
                      pushStatus && detail.portalSyncEnabled
                        ? run(
                            () => pushStatus(detail.id, "BOOKED"),
                            "Marked booked in Google"
                          )
                        : run(
                            () => actions.setStatus(detail.id, "BOOKED"),
                            "Marked booked"
                          )
                    }
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Mark booked
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 w-full justify-start gap-2"
                    disabled={pending || leadStatusDisabled || detail.status === "ARCHIVED"}
                    onClick={() =>
                      pushStatus && detail.portalSyncEnabled
                        ? run(
                            () => pushStatus(detail.id, "ARCHIVE"),
                            "Archived in Google"
                          )
                        : run(
                            () => actions.setStatus(detail.id, "ARCHIVED"),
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
                      className="h-8 w-full justify-start gap-2"
                      disabled={pending || leadStatusDisabled}
                      onClick={() =>
                        run(
                          () => actions.setStatus(detail.id, "NEW"),
                          "Reopened"
                        )
                      }
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reopen
                    </Button>
                  )}
                </div>
                )}

                {pushStatus &&
                  detail.portalSyncEnabled &&
                  detail.googleStatusSyncState !== "NONE" && (
                    <p className="mt-2 text-[11px]">
                      {detail.googleStatusSyncState === "SYNCED" && (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          Synced to Google ✓
                        </span>
                      )}
                      {detail.googleStatusSyncState === "PENDING" && (
                        <span className="text-muted-foreground">Syncing to Google…</span>
                      )}
                      {detail.googleStatusSyncState === "FAILED" && (
                        <span className="text-destructive">
                          Google sync failed
                          {detail.googleStatusSyncError
                            ? ` — ${detail.googleStatusSyncError}`
                            : ""}{" "}
                          (click again to retry)
                        </span>
                      )}
                    </p>
                  )}
              </div>
            </div>
          </LsaPanel>

          {detail.note && (
            <LsaPanel className="flex flex-col overflow-hidden">
              <PanelHeader>Notes</PanelHeader>
              <div className="p-4">
                <p className="text-[12.5px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
                  {detail.note}
                </p>
                <p className="mt-2 text-[10.5px] text-muted-foreground/60">
                  From Google — read-only.
                </p>
              </div>
            </LsaPanel>
          )}
        </div>

        {/* ── Conversation ───────────────────────────────────────── */}
        {/* Right pane stretches to the left rail's height; the panel is
            absolutely filled on desktop so a long transcript scrolls inside
            it instead of driving the row taller. */}
        <div className="relative lg:min-h-0">
        <LsaPanel
          className="min-h-[460px] lg:absolute lg:inset-0 lg:min-h-0"
          bodyClassName="flex flex-col h-full min-h-0"
        >
          <div className="flex items-center gap-2 px-5 py-3.5 border-b border-border/40">
            <MessagesSquare className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="text-[13px] font-semibold tracking-tight">Messages</h3>
            <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
              {detail.messages.length} message
              {detail.messages.length === 1 ? "" : "s"}
            </span>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5 space-y-4">
            {detail.messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 h-full text-center px-6">
                <MessagesSquare className="h-6 w-6 text-muted-foreground/40" />
                <p className="text-[12.5px] text-muted-foreground">
                  {isCall
                    ? "This is a phone-call lead. Google doesn't expose the call recording or transcript through the API — only the caller's number and time."
                    : "No messages yet."}
                </p>
              </div>
            ) : (
              detail.messages.map((m, i) => {
                if (m.source === "CALL") {
                  const s = m.callDurationMillis
                    ? Math.round(m.callDurationMillis / 1000)
                    : null;
                  const dur =
                    s != null
                      ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`
                      : null;
                  return (
                    <div key={m.id} className="flex flex-col items-start">
                      <span className="mb-1 inline-flex items-center gap-1 px-1 text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400">
                        <Phone className="h-3 w-3" />
                        Call{dur ? ` · ${dur}` : ""}
                      </span>
                      <div className="max-w-[85%] rounded-2xl rounded-tl-md bg-muted px-3.5 py-2.5 ring-1 ring-inset ring-border/60">
                        {archiveCall && m.hasRecording && (
                          <audio
                            controls
                            preload="none"
                            src={`/api/lsa/recordings/${m.id}`}
                            className="mb-2 h-9 w-full min-w-[240px]"
                          />
                        )}
                        {m.body ? (
                          <MessageText text={m.body} />
                        ) : transcribeCall && m.hasRecordingUrl ? (
                          <div className="flex items-center gap-2">
                            <span className="text-[12.5px] text-muted-foreground italic">
                              {m.hasRecording
                                ? "Recording saved · not transcribed yet."
                                : "Not transcribed yet."}
                            </span>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1.5"
                              disabled={pending}
                              onClick={() =>
                                run(
                                  () => transcribeCall(m.id),
                                  "Transcribed"
                                )
                              }
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              Transcribe
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[12.5px] text-muted-foreground italic">
                            No recording available.
                          </span>
                        )}
                        {archiveCall && !m.hasRecording && m.hasRecordingUrl && m.body && (
                          <div className="mt-2">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1.5"
                              disabled={pending}
                              onClick={() =>
                                run(
                                  () => archiveCall(m.id),
                                  "Recording saved"
                                )
                              }
                            >
                              <Download className="h-3.5 w-3.5" />
                              Save recording to play
                            </Button>
                          </div>
                        )}
                        <p className="mt-1 text-[10px] text-muted-foreground tabular-nums">
                          {formatMessageDate(m.sentAt)}
                        </p>
                      </div>
                    </div>
                  );
                }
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
                      newRun ? "" : "-mt-2.5"
                    }`}
                  >
                    {newRun && (
                      <span className="mb-1 px-1 text-[10.5px] font-medium text-muted-foreground">
                        {sender}
                      </span>
                    )}
                    <div
                      className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 ring-1 ring-inset ${
                        inbound
                          ? "bg-muted text-foreground ring-border/60 rounded-tl-md"
                          : "bg-emerald-500/20 ring-emerald-500/30 rounded-tr-md"
                      }`}
                    >
                      <MessageText text={m.body} />
                      <p className="mt-1 text-[10px] text-muted-foreground tabular-nums">
                        {formatMessageDate(m.sentAt)}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Composer pinned at the bottom (message leads only) */}
          {readOnly ? null : isCall ? (
            <div className="border-t border-border/40 p-3">
              <p className="text-[11px] text-muted-foreground text-center">
                Phone-call lead — no in-app reply. Call the customer back on their
                number above.
              </p>
            </div>
          ) : (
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
                Replies go to the customer on {businessName}&apos;s behalf and stop the
                auto follow-up sequence.
              </p>
            </div>
          )}
        </LsaPanel>
        </div>
      </div>
    </div>
  );
}
