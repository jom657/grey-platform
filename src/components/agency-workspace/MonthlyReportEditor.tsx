"use client";

// The Report tab on the client pages (portal and team): month chips for the last 6 months, then either
// "Draft report" (no report yet) or the editor with a live preview of what the client will see.
// Edits save explicitly ("Save"); leaving with unsaved changes warns. Read-only for team members
// who aren't admins or managers.
import { useEffect, useMemo, useReducer, useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { draftReport, emailReport, publishAndEmailReport, publishReport, refreshReportNumbers, saveReport, unpublishReport } from "@/actions/agency-workspace";
import { OverviewView } from "@/components/client-report/OverviewView";
import { WorkView } from "@/components/client-report/WorkView";
import { fmtDay, monthLabel, previousMonth } from "@/components/client-report/format";
import { publishedToReport, periodLabel } from "@/lib/reports/monthly/to-report";
import type { ReportTabData } from "@/lib/reports/monthly/tab-data";
import type { MonthlyReportRow } from "@/lib/reports/monthly/store";
import { cn } from "@/lib/utils";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";
import {
  CONFLICT_MESSAGE,
  IMPROVED_LINES,
  editorReducer,
  monthChipLabel,
  reportButtons,
  saveReportEdits,
  type ReportButtonKey,
} from "./report-editor-state";
import { confirmLeave, setUnsavedChanges } from "./unsaved-changes";

type Scope = "portal" | "team";
const EMAIL_ACTIONS = { publishAndEmail: publishAndEmailReport, email: emailReport };

const AI_FALLBACK = "Written from a template; the AI draft wasn't available";
const UNPUBLISHED_NOTE = "Until you publish, the link shows the automatic report for this month.";
const VERDICT_MAX = 140;
const SUMMARY_MAX = 600;
const IMPROVED_MAX = 160;
const TITLE_MAX = 200;
const LONG_MAX = 2000;
const KIND_LABEL: Record<string, string> = {
  BLOG_POST: "Blog post",
  SOCIAL_POST: "Social post",
  GBP_POST: "Profile post",
  REVIEW_REPLY: "Review reply",
  SEO_FIX: "Website fix",
  PHOTO: "Photo",
  MANUAL: "Added by you",
};
const today = () => new Date().toISOString().slice(0, 10);
const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function MonthlyReportEditor({
  scope,
  clientAccountId,
  data,
  readOnly,
  readOnlyNote = TEAM_READ_ONLY,
  hasContactEmail,
  recipients = [],
}: {
  scope: Scope;
  clientAccountId: string;
  data: ReportTabData;
  readOnly: boolean;
  readOnlyNote?: string;
  /** The client row has a contact email (the monthly email goes there). */
  hasContactEmail: boolean;
  /** Who the email goes to: the contact email, then the cc emails. */
  recipients?: string[];
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const monthHref = (m: string) => {
    const q = new URLSearchParams(searchParams?.toString() ?? "");
    q.set("tab", "report");
    q.set("reportMonth", m);
    return `${pathname}?${q.toString()}`;
  };
  const { row } = data;

  return (
    <section className="space-y-5">
      <nav aria-label="Report month" className="flex flex-wrap gap-2">
        {data.months.map((m) => {
          const on = m.month === data.month;
          const label = monthChipLabel(m.state, m.at);
          return (
            <Link
              key={m.month}
              href={monthHref(m.month)}
              scroll={false}
              aria-current={on ? "page" : undefined}
              onClick={(e) => {
                if (!on && !confirmLeave()) e.preventDefault();
              }}
              className={cn(
                "inline-flex min-h-[44px] flex-col justify-center rounded-xl border px-3 py-1 text-sm transition-colors",
                on ? "border-primary bg-primary/10 font-semibold text-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <span>{monthLabel(m.month)}</span>
              {label && <span className={cn("text-xs font-normal", m.state === "draft" ? "text-primary" : "text-muted-foreground")}>{label}</span>}
            </Link>
          );
        })}
      </nav>

      {row && data.preview ? (
        <ReportEditorBody
          key={`${row.id}:${row.updatedAt}`}
          scope={scope}
          clientAccountId={clientAccountId}
          row={row}
          base={data.preview}
          readOnly={readOnly}
          readOnlyNote={readOnlyNote}
          hasContactEmail={hasContactEmail}
          recipients={recipients}
        />
      ) : (
        <DraftForm scope={scope} clientAccountId={clientAccountId} month={data.month} defaultPeriod={data.defaultPeriod} readOnly={readOnly} readOnlyNote={readOnlyNote} />
      )}
    </section>
  );
}

function DraftForm({
  scope,
  clientAccountId,
  month,
  defaultPeriod,
  readOnly,
  readOnlyNote,
}: {
  scope: Scope;
  clientAccountId: string;
  month: string;
  defaultPeriod: { start: string; end: string };
  readOnly: boolean;
  readOnlyNote: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [from, setFrom] = useState(defaultPeriod.start);
  const [to, setTo] = useState(defaultPeriod.end);
  const min = `${previousMonth(month)}-01`;
  const t = today();
  const max = defaultPeriod.end < t ? defaultPeriod.end : t;

  function draft() {
    start(async () => {
      try {
        const changed = from !== defaultPeriod.start || to !== defaultPeriod.end;
        await draftReport(clientAccountId, month, changed ? { start: from, end: to } : undefined, scope);
        router.refresh();
      } catch (e) {
        toast.error(errText(e, "Couldn't draft the report."));
      }
    });
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
        <h2 className="text-lg font-semibold text-foreground">{monthLabel(month)} report</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">No report for this month yet. Pick the dates it covers, then draft it.</p>
      <div className="mt-4 grid max-w-md gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="report-from">From</Label>
          <Input id="report-from" type="date" className="min-h-[44px]" value={from} min={min} max={to || max} onChange={(e) => setFrom(e.target.value)} disabled={readOnly || pending} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="report-to">To</Label>
          <Input id="report-to" type="date" className="min-h-[44px]" value={to} min={from || min} max={max} onChange={(e) => setTo(e.target.value)} disabled={readOnly || pending} />
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button className="min-h-[44px]" onClick={draft} disabled={readOnly || pending || !from || !to}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {pending ? "Drafting…" : "Draft report"}
        </Button>
        {pending && <span className="text-sm text-muted-foreground">Writing the draft. This can take a minute.</span>}
        {readOnly && <span className="text-sm text-muted-foreground">{readOnlyNote}</span>}
      </div>
    </div>
  );
}

function ReportEditorBody({
  scope,
  clientAccountId,
  row,
  base,
  readOnly,
  readOnlyNote,
  hasContactEmail,
  recipients,
}: {
  scope: Scope;
  clientAccountId: string;
  row: MonthlyReportRow;
  base: NonNullable<ReportTabData["preview"]>;
  readOnly: boolean;
  readOnlyNote: string;
  hasContactEmail: boolean;
  recipients: string[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, dispatch] = useReducer(editorReducer, { content: row.content, dirty: false });
  const [updatedAt, setUpdatedAt] = useState(row.updatedAt);
  const [conflict, setConflict] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [confirmRedraft, setConfirmRedraft] = useState(false);
  const [confirmSend, setConfirmSend] = useState<"publishAndEmail" | "email" | null>(null);
  const [sendReason, setSendReason] = useState<string | null>(null);
  const [line, setLine] = useState({ doneOn: row.periodEnd, title: "", url: "" });
  const { content, dirty } = state;
  const locked = readOnly || pending;

  // The page-wide flag: the month chips and the client page tabs ask before dropping these edits.
  useEffect(() => {
    setUnsavedChanges(dirty);
    return () => setUnsavedChanges(false);
  }, [dirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const preview = useMemo(
    () => publishedToReport(base, { content, publishedAt: row.publishedAt, periodStart: row.periodStart, periodEnd: row.periodEnd, month: row.month }),
    [base, content, row.publishedAt, row.periodStart, row.periodEnd, row.month],
  );

  /** Saves pending edits; false when the save failed (the action that wanted it then stops). */
  async function saveNow(): Promise<boolean> {
    const r = await saveReportEdits((c, id, edits, expected) => saveReport(c, id, edits, expected, scope), { clientAccountId, id: row.id, content, updatedAt });
    if (r.ok) {
      setUpdatedAt(r.updatedAt);
      dispatch({ type: "reset", content });
      return true;
    }
    if (r.conflict) setConflict(true);
    else toast.error(r.message);
    return false;
  }

  function save() {
    start(async () => {
      if (await saveNow()) {
        toast.success("Report saved");
        router.refresh();
      }
    });
  }

  /** Saves first when there are unsaved edits, so an action never drops them. */
  function act(task: () => Promise<unknown>, done: string | null, fallback: string) {
    start(async () => {
      try {
        if (dirty && !(await saveNow())) return;
        await task();
        if (done) toast.success(done);
        router.refresh();
      } catch (e) {
        const m = errText(e, fallback);
        if (m === CONFLICT_MESSAGE) setConflict(true);
        else toast.error(m);
      }
    });
  }

  /** Saves pending edits, then publishes (when asked) and emails. A refusal shows its reason inline. */
  function send(kind: "publishAndEmail" | "email") {
    start(async () => {
      try {
        if (dirty && !(await saveNow())) return;
        const res = await EMAIL_ACTIONS[kind](clientAccountId, row.id, scope);
        if (res.ok) {
          setSendReason(null);
          toast.success(`Report emailed to ${res.to.join(", ")}`);
        } else {
          setSendReason(res.reason);
        }
        router.refresh();
      } catch (e) {
        const m = errText(e, "Couldn't send the report.");
        if (m === CONFLICT_MESSAGE) setConflict(true);
        else toast.error(m);
      }
    });
  }

  const run: Record<ReportButtonKey, () => void> = {
    refresh: () => act(() => refreshReportNumbers(clientAccountId, row.id, scope), "Numbers refreshed", "Couldn't refresh the numbers."),
    redraft: () => setConfirmRedraft(true),
    publish: () => act(() => publishReport(clientAccountId, row.id, scope), "Report published", "Couldn't publish the report."),
    publishAndEmail: () => setConfirmSend("publishAndEmail"),
    unpublish: () => act(() => unpublishReport(clientAccountId, row.id, scope), "Report unpublished", "Couldn't unpublish the report."),
    email: () => setConfirmSend("email"),
  };
  const buttons = reportButtons({ status: row.status, sent: !!row.sentAt, readOnly, pending, hasContactEmail });
  const reasons = [...new Set(buttons.map((b) => b.reason).filter((r): r is string => !!r))];
  const status = row.status === "DRAFT" ? "Draft" : row.sentAt ? `Sent ${fmtDay(row.sentAt)}` : row.publishedAt ? `Published ${fmtDay(row.publishedAt)}` : "Published";

  function addLine() {
    const title = line.title.trim();
    if (!title) return toast.error("A work line needs a title");
    dispatch({ type: "addWork", line: { title: title.slice(0, TITLE_MAX), url: line.url.trim() || null, doneOn: line.doneOn } });
    setLine({ ...line, title: "", url: "" });
  }

  return (
    <div className="space-y-4">
      {/* Status and actions */}
      <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", row.status === "DRAFT" ? "border-primary/40 bg-primary/10 text-primary" : "border-border bg-muted text-foreground")}>{status}</span>
          <span className="text-sm text-muted-foreground">{periodLabel(row.periodStart, row.periodEnd)}</span>
          {dirty && <span className="text-sm font-medium text-foreground">Unsaved changes</span>}
        </div>
        {row.status === "DRAFT" && <p className="mt-2 text-sm text-muted-foreground">{UNPUBLISHED_NOTE}</p>}
        {row.aiError && <p className="mt-2 text-sm text-muted-foreground">{AI_FALLBACK}</p>}
        {conflict && (
          <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted px-3 py-2 text-sm text-foreground">
            {CONFLICT_MESSAGE}
            <Button variant="outline" className="min-h-[44px]" onClick={() => router.refresh()}>
              Reload
            </Button>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button className="min-h-[44px]" onClick={save} disabled={locked || !dirty}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Save
          </Button>
          {buttons.map((b) => (
            <span key={b.key} title={b.reason} className="inline-flex">
              <Button variant="outline" className="min-h-[44px]" onClick={run[b.key]} disabled={b.disabled}>
                {b.label}
              </Button>
            </span>
          ))}
        </div>
        {!row.sentAt && (sendReason ?? row.sendError) && (
          <p role="alert" className="mt-2 text-sm font-medium text-foreground">
            Not emailed: {sendReason ?? row.sendError}
          </p>
        )}
        {readOnly ? (
          <p className="mt-2 text-sm text-muted-foreground">{readOnlyNote}</p>
        ) : (
          reasons.map((r) => (
            <p key={r} className="mt-2 text-sm text-muted-foreground">
              {r}
            </p>
          ))
        )}
      </div>

      {/* Phones and tablets: one pane at a time. */}
      <div role="group" aria-label="Show" className="inline-flex rounded-xl border border-border bg-card p-1 lg:hidden">
        {[
          { on: !showPreview, label: "Edit", set: false },
          { on: showPreview, label: "Preview", set: true },
        ].map((t) => (
          <button
            key={t.label}
            type="button"
            aria-pressed={t.on}
            onClick={() => setShowPreview(t.set)}
            className={cn("min-h-[44px] rounded-lg px-4 text-sm font-medium", t.on ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Editor */}
        <div className={cn("min-w-0 space-y-5 rounded-2xl border border-border bg-card p-4 sm:p-5", showPreview && "hidden lg:block")}>
          <Field id="verdict" label="Verdict" hint="One sentence at the top of the report" count={content.verdict.length} max={VERDICT_MAX}>
            <Input id="verdict" className="min-h-[44px]" value={content.verdict} maxLength={VERDICT_MAX} disabled={locked} onChange={(e) => dispatch({ type: "field", field: "verdict", value: e.target.value })} />
          </Field>
          <Field id="summary" label="Summary" hint="Optional" count={content.summary.length} max={SUMMARY_MAX}>
            <Textarea id="summary" rows={4} value={content.summary} maxLength={SUMMARY_MAX} disabled={locked} onChange={(e) => dispatch({ type: "field", field: "summary", value: e.target.value })} />
          </Field>

          {content.headline.length > 0 && (
            <fieldset className="grid gap-1">
              <legend className="mb-1 text-sm font-medium text-foreground">Headline numbers</legend>
              {content.headline.map((h) => (
                <label key={h.key} className="flex min-h-[44px] items-center gap-3 text-sm text-foreground">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={h.shown} disabled={locked} onChange={() => dispatch({ type: "toggleHeadline", key: h.key })} />
                  <span>
                    {h.label}: <span className="tabular-nums">{Math.round(h.value).toLocaleString("en-US")}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          {content.aiVisibility && (
            <label className="flex min-h-[44px] items-center gap-3 text-sm text-foreground">
              <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={content.aiVisibility.shown} disabled={locked} onChange={() => dispatch({ type: "toggleAiVisibility" })} />
              <span>
                Show AI visibility: <span className="tabular-nums">{content.aiVisibility.found} of {content.aiVisibility.answers}</span> AI answers
              </span>
            </label>
          )}

          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium text-foreground">What improved</legend>
            {content.improved.map((l, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input aria-label={`What improved, line ${i + 1}`} className="min-h-[44px]" value={l} maxLength={IMPROVED_MAX} disabled={locked} onChange={(e) => dispatch({ type: "setImproved", index: i, value: e.target.value })} />
                <Button variant="ghost" className="min-h-[44px]" disabled={locked} onClick={() => dispatch({ type: "removeImproved", index: i })}>
                  Remove
                </Button>
              </div>
            ))}
            <div>
              <Button variant="outline" className="min-h-[44px]" disabled={locked || content.improved.length >= IMPROVED_LINES} onClick={() => dispatch({ type: "addImproved" })}>
                Add line
              </Button>
            </div>
          </fieldset>

          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium text-foreground">Work done</legend>
            {content.work.length === 0 && <p className="text-sm text-muted-foreground">No work for this period yet.</p>}
            <ul className="grid gap-1">
              {content.work.map((w, i) => (
                <li key={`${w.kind}|${w.doneOn}|${w.title}|${w.url ?? ""}|${i}`} className={cn("flex items-center gap-3 border-b border-border py-1 last:border-0", w.hidden && "opacity-60")}>
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-sm text-foreground", w.hidden && "line-through")}>{w.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {fmtDay(w.doneOn)} · {KIND_LABEL[w.kind] ?? w.kind}
                      {w.hidden ? " · hidden" : ""}
                    </p>
                  </div>
                  {w.kind === "MANUAL" ? (
                    <Button variant="ghost" className="min-h-[44px]" disabled={locked} onClick={() => dispatch({ type: "removeWork", index: i })}>
                      Remove
                    </Button>
                  ) : (
                    <Button variant="outline" className="min-h-[44px]" disabled={locked} onClick={() => dispatch({ type: "toggleWork", index: i })}>
                      {w.hidden ? "Show" : "Hide"}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <div className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[9.5rem_1fr]">
              <Input aria-label="Date" type="date" className="min-h-[44px]" value={line.doneOn} min={row.periodStart} max={row.periodEnd} disabled={locked} onChange={(e) => setLine({ ...line, doneOn: e.target.value })} />
              <Input aria-label="What was done" placeholder="What was done" className="min-h-[44px]" value={line.title} maxLength={TITLE_MAX} disabled={locked} onChange={(e) => setLine({ ...line, title: e.target.value })} />
              <Input aria-label="Link (optional)" placeholder="Link (optional)" type="url" className="min-h-[44px] sm:col-span-2" value={line.url} disabled={locked} onChange={(e) => setLine({ ...line, url: e.target.value })} />
              <div className="sm:col-span-2">
                <Button variant="outline" className="min-h-[44px]" disabled={locked} onClick={addLine}>
                  Add line
                </Button>
              </div>
            </div>
          </fieldset>

          <Field id="coming-up" label="Coming up" count={content.comingUp.length} max={LONG_MAX}>
            <Textarea id="coming-up" rows={4} value={content.comingUp} maxLength={LONG_MAX} disabled={locked} onChange={(e) => dispatch({ type: "field", field: "comingUp", value: e.target.value })} />
          </Field>
          <Field id="note" label="Note from your team" hint={`Optional, signed ${base.agency.brandName}`} count={content.note.length} max={LONG_MAX}>
            <Textarea id="note" rows={3} value={content.note} maxLength={LONG_MAX} disabled={locked} onChange={(e) => dispatch({ type: "field", field: "note", value: e.target.value })} />
          </Field>
        </div>

        {/* Preview: the client's own views, from the content above (unsaved edits included). */}
        <div className={cn("min-w-0", !showPreview && "hidden lg:block")}>
          <p className="mb-2 text-sm font-medium text-muted-foreground">Preview</p>
          <div className="overflow-hidden rounded-2xl border border-border">
            <div className="client-report bg-background text-foreground" style={{ "--report-accent": base.agency.accent } as CSSProperties}>
              <div className="grid gap-8 p-5">
                <OverviewView report={preview} linkFor={() => "#report-preview-work"} />
                <div id="report-preview-work" className="grid gap-4 border-t border-border pt-8">
                  <WorkView report={preview} />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <AlertDialog open={confirmSend !== null} onOpenChange={(o) => !o && setConfirmSend(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmSend === "publishAndEmail" ? "Publish and email client?" : "Email client?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmSend === "publishAndEmail" ? "The report is published and " : "The report is "}
              emailed with a new link. The old link keeps working for 30 days.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="text-sm text-foreground">
            <p className="mb-1 font-medium">Sending to</p>
            <ul className="grid gap-0.5">
              {recipients.map((r, i) => (
                <li key={r} className="break-all">
                  {r}
                  <span className="text-muted-foreground">{i === 0 ? "" : " (cc)"}</span>
                </li>
              ))}
            </ul>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-[44px]">Cancel</AlertDialogCancel>
            <AlertDialogAction className="min-h-[44px]" onClick={() => confirmSend && send(confirmSend)}>
              Send report
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmRedraft} onOpenChange={setConfirmRedraft}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Redraft with AI?</AlertDialogTitle>
            <AlertDialogDescription>
              This replaces the verdict, summary, what improved and coming up. Hidden items and lines you added are kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-[44px]">Cancel</AlertDialogCancel>
            <AlertDialogAction className="min-h-[44px]" onClick={() => act(() => draftReport(clientAccountId, row.month, undefined, scope), null, "Couldn't redraft the report.")}>
              Redraft
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Field({ id, label, hint, count, max, children }: { id: string; label: string; hint?: string; count: number; max: number; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-xs tabular-nums text-muted-foreground">
          {count}/{max}
        </span>
      </div>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
