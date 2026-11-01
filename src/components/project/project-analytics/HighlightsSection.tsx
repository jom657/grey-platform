"use client";

import { Fragment, useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  approveHighlights,
  draftHighlights,
  getHighlights,
  saveHighlightEdits,
  saveIndustryUpdate,
  saveReportBrief,
  unapproveHighlights,
  type HighlightReport,
  type HighlightsView,
  type ReportBrief,
} from "@/actions/highlights";
import { BLOCKS, BLOCK_LABEL, type Paragraphs } from "@/lib/highlights/types";
import { shortDate } from "./summary-format";

type Status = HighlightsView["months"][number]["status"];

const STATUS_LABEL: Record<Status, string> = {
  NONE: "Not drafted",
  DRAFTING: "Drafting",
  READY: "Ready to review",
  FAILED: "Failed",
  APPROVED: "Approved",
};
const STATUS_CHIP: Record<Status, string> = {
  NONE: "bg-muted text-muted-foreground ring-border",
  DRAFTING: "bg-sky-500/12 text-sky-700 ring-sky-500/25 dark:text-sky-300",
  READY: "bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-300",
  FAILED: "bg-rose-500/12 text-rose-700 ring-rose-500/25 dark:text-rose-300",
  APPROVED: "bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300",
};

const BRIEF_FIELDS: { key: keyof ReportBrief; label: string }[] = [
  { key: "goal", label: "Goal" },
  { key: "strategy", label: "Strategy" },
  { key: "roadblocks", label: "Roadblocks" },
  { key: "notes", label: "Notes" },
];

const SIGN_OFF =
  "If you have questions or want a call, reply to your account manager or send a request from this project.";

/** URLs in plain text become links (Google news). */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s)]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="break-all underline underline-offset-2">
            {p}
          </a>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        )
      )}
    </>
  );
}

/** Monthly highlights: the plan, then one approved report per month. */
export function HighlightsSection({ projectId, isClientUser }: { projectId: string; isClientUser: boolean }) {
  // `?month=YYYY-MM` (from Automations → Monthly highlights → Review) opens that
  // month and scrolls to it once.
  const linkedMonth = useSearchParams().get("month") ?? undefined;
  const sectionRef = useRef<HTMLElement>(null);
  const scrolled = useRef(false);
  const [view, setView] = useState<HighlightsView | null>(null);
  const [unlinked, setUnlinked] = useState(false);
  const [month, setMonth] = useState<string | undefined>(linkedMonth);
  const [error, setError] = useState(false);

  const apply = useCallback((res: Awaited<ReturnType<typeof getHighlights>>) => {
    if ("state" in res) setUnlinked(true);
    else setView(res);
    setError(false);
  }, []);

  const load = useCallback(
    (m?: string) =>
      getHighlights(projectId, m)
        .then(apply)
        .catch(() => setError(true)),
    [projectId, apply]
  );

  useEffect(() => {
    let cancelled = false;
    getHighlights(projectId, month)
      .then((res) => {
        if (!cancelled) apply(res);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, month, apply]);

  useEffect(() => {
    if (!linkedMonth || !view || scrolled.current) return;
    scrolled.current = true;
    sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [linkedMonth, view]);

  // Poll while the selected month is drafting.
  const drafting = view?.report?.status === "DRAFTING";
  useEffect(() => {
    if (!drafting) return;
    const t = setInterval(() => void load(month), 5000);
    return () => clearInterval(t);
  }, [drafting, load, month]);

  if (unlinked) return null;
  if (error) {
    return (
      <Card className="!py-0">
        <p className="px-5 py-5 text-[13px] text-muted-foreground">Monthly highlights couldn&apos;t be loaded.</p>
      </Card>
    );
  }
  if (!view) return <div className="h-[220px] animate-pulse rounded-2xl bg-muted/60 dark:bg-card/50" />;

  const selected = view.report?.month ?? month ?? view.months[0]?.month;

  return (
    <section ref={sectionRef} className="scroll-mt-4 space-y-4" aria-labelledby="highlights-heading">
      <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
        <div>
          <h2 id="highlights-heading" className="text-[18px] font-semibold tracking-tight">
            Monthly highlights
          </h2>
          <p className="text-[13px] text-muted-foreground">
            What each month brought, compared with the month before.
          </p>
        </div>
        {view.months.length > 0 && (
          <label className="flex items-center gap-2 text-[13px]">
            <span className="text-muted-foreground">Month</span>
            <select
              value={selected}
              onChange={(e) => setMonth(e.target.value)}
              className="h-8 rounded-lg border border-border/60 bg-background px-2 text-[13px] dark:bg-card/40"
            >
              {view.months.map((m) => (
                <option key={m.month} value={m.month}>
                  {m.label}
                  {view.canEdit ? ` (${STATUS_LABEL[m.status]})` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <PlanCard projectId={projectId} brief={view.brief} canEdit={view.canEdit} onSaved={() => load(selected)} />

      {view.months.length === 0 ? (
        <Card className="!py-0">
          <p className="px-5 py-6 text-[13px] text-muted-foreground">
            {isClientUser
              ? "Your first monthly highlights will appear here once the team has reviewed last month."
              : "No finished months yet."}
          </p>
        </Card>
      ) : view.canEdit ? (
        <TeamMonth
          key={`${selected}-${view.report?.status ?? "NONE"}`}
          projectId={projectId}
          month={selected!}
          label={view.months.find((m) => m.month === selected)?.label ?? selected!}
          report={view.report}
          canEditNews={view.canEditNews}
          news={view.news}
          reload={() => load(selected)}
        />
      ) : view.report ? (
        <ReportCard report={view.report} />
      ) : null}
    </section>
  );
}

// ── Our plan ────────────────────────────────────────────────────────────────

function PlanCard({
  projectId,
  brief,
  canEdit,
  onSaved,
}: {
  projectId: string;
  brief: ReportBrief;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ReportBrief>(brief);
  const [pending, start] = useTransition();
  const filled = BRIEF_FIELDS.filter((f) => brief[f.key]);

  if (!canEdit && filled.length === 0) return null;

  const save = () =>
    start(async () => {
      const r = await saveReportBrief(projectId, draft);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Plan saved");
      setEditing(false);
      onSaved();
    });

  return (
    <Card className="!gap-0 !py-0">
      <div className="flex items-center justify-between gap-3 border-b border-border/60 px-5 py-3.5">
        <h3 className="text-[15px] font-semibold tracking-tight">Our plan</h3>
        {canEdit && !editing && (
          <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => { setDraft(brief); setEditing(true); }}>
            <Pencil className="h-3.5 w-3.5" aria-hidden />
            Edit plan
          </Button>
        )}
      </div>
      {editing ? (
        <div className="space-y-3 px-5 py-4">
          {BRIEF_FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="text-[12.5px] font-medium">{f.label}</span>
              <Textarea
                value={draft[f.key] ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                rows={f.key === "strategy" ? 4 : 2}
                className="mt-1 text-[13px]"
              />
            </label>
          ))}
          <p className="text-[12px] text-muted-foreground">Clients see every field that isn&apos;t empty.</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={save} disabled={pending}>
              {pending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}
              Save plan
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </div>
      ) : filled.length === 0 ? (
        <p className="px-5 py-4 text-[13px] text-muted-foreground">
          Add the goal and strategy. Clients see them above every monthly report.
        </p>
      ) : (
        <dl className="space-y-3 px-5 py-4">
          {filled.map((f) => (
            <div key={f.key}>
              <dt className="text-[12.5px] font-medium text-muted-foreground">{f.label}</dt>
              <dd className="mt-0.5 whitespace-pre-line text-[14px] leading-relaxed">{brief[f.key]}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

// ── The report ──────────────────────────────────────────────────────────────

function ReportCard({
  report,
  editable,
  edits,
  onEdit,
  newsSlot,
}: {
  report: HighlightReport;
  editable?: boolean;
  edits?: Paragraphs;
  onEdit?: (b: keyof Paragraphs, v: string) => void;
  newsSlot?: React.ReactNode;
}) {
  const blocks = BLOCKS.filter((b) => report.lines[b].length > 0 || report.paragraphs[b]);
  return (
    <Card className="!gap-0 !py-0">
      <div className="border-b border-border/60 px-5 py-4">
        <h3 className="text-[17px] font-semibold tracking-tight">{report.label}</h3>
        <p className="mt-0.5 text-[13.5px] text-muted-foreground">
          Here&apos;s how {report.label} went for {report.businessName}.
        </p>
      </div>
      <div className="divide-y divide-border/50">
        {blocks.map((b) => (
          <section key={b} className="px-5 py-4">
            <h4 className="text-[14px] font-semibold">{BLOCK_LABEL[b]}</h4>
            {report.lines[b].length > 0 && (
              <ul className="mt-2 space-y-1">
                {report.lines[b].map((l) => (
                  <li key={l} className="flex gap-2.5 text-[13.5px] leading-snug">
                    <span aria-hidden className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" />
                    <span>{l}</span>
                  </li>
                ))}
              </ul>
            )}
            {editable && edits ? (
              <Textarea
                aria-label={`${BLOCK_LABEL[b]} summary`}
                value={edits[b] ?? ""}
                onChange={(e) => onEdit?.(b, e.target.value)}
                rows={3}
                className="mt-3 text-[13.5px]"
              />
            ) : (
              report.paragraphs[b] && (
                <p className="mt-3 max-w-[72ch] text-[14px] leading-relaxed">{report.paragraphs[b]}</p>
              )
            )}
          </section>
        ))}
        {(report.industryUpdate || newsSlot) && (
          <section className="px-5 py-4">
            <h4 className="text-[14px] font-semibold">Google news this month</h4>
            {newsSlot ?? (
              <p className="mt-2 max-w-[72ch] whitespace-pre-line text-[13.5px] leading-relaxed text-muted-foreground">
                <Linkified text={report.industryUpdate!} />
              </p>
            )}
          </section>
        )}
        <p className="px-5 py-4 text-[13.5px] text-muted-foreground">{SIGN_OFF}</p>
      </div>
    </Card>
  );
}

// ── Team review ─────────────────────────────────────────────────────────────

function TeamMonth({
  projectId,
  month,
  label,
  report,
  canEditNews,
  news,
  reload,
}: {
  projectId: string;
  month: string;
  label: string;
  report: HighlightReport | null;
  canEditNews: boolean;
  news: string | null;
  reload: () => void;
}) {
  const status: Status = report?.status ?? "NONE";
  const [note, setNote] = useState("");
  const [askNote, setAskNote] = useState(false);
  const [edits, setEdits] = useState<Paragraphs | null>(report ? { ...report.paragraphs } : null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? "Something went wrong");
      toast.success(done);
      reload();
    });

  const draft = () => run(() => draftHighlights(projectId, month, note || undefined), "Drafting started");
  const dirty =
    !!report && !!edits && BLOCKS.some((b) => (edits[b] ?? "") !== (report.paragraphs[b] ?? ""));
  const hasFacts = !!report && BLOCKS.some((b) => report.lines[b].length > 0);
  // A failed month that has its numbers can be written by hand.
  const editable = status === "READY" || (status === "FAILED" && hasFacts);
  // Drafting again clears the team's saved edits: say so before it happens.
  const hasSavedEdits =
    !!report?.aiParagraphs &&
    BLOCKS.some((b) => (report.paragraphs[b] ?? "") !== (report.aiParagraphs![b] ?? ""));

  return (
    <div className="space-y-4">
      <Card className="!py-0">
        <div className="flex flex-wrap items-center gap-3 px-5 py-3.5">
          <span className={cn("rounded-full px-2.5 py-1 text-[12px] font-medium ring-1 ring-inset", STATUS_CHIP[status])}>
            {STATUS_LABEL[status]}
          </span>
          <span className="min-w-0 flex-1 text-[13px] text-muted-foreground">
            {status === "NONE" && `${label} hasn't been drafted yet. Drafts run from Automations → Monthly highlights, or click Draft.`}
            {status === "DRAFTING" && (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                Drafting. This takes a minute or two.
              </span>
            )}
            {status === "FAILED" &&
              `${report?.error ?? "The draft failed."}${hasFacts ? " You can also write the summaries below." : ""}`}
            {status === "READY" && "Check the numbers and the text, edit if needed, then approve. Clients see it once approved."}
            {status === "APPROVED" && report?.approvedAt && `Approved ${shortDate(report.approvedAt.slice(0, 10))}. Clients can see this month.`}
          </span>
          <div className="flex flex-wrap gap-2">
            {status === "FAILED" && hasFacts && (
              <Button size="sm" variant="outline" disabled={pending}
                onClick={() => run(() => saveHighlightEdits(projectId, month, edits!), "Saved and ready to approve")}>
                Save and mark ready
              </Button>
            )}
            {(status === "NONE" || status === "FAILED") && (
              <Button size="sm" onClick={draft} disabled={pending}>
                Draft highlights
              </Button>
            )}
            {status === "READY" && (
              <>
                {dirty && (
                  <Button size="sm" variant="outline" disabled={pending}
                    onClick={() => run(() => saveHighlightEdits(projectId, month, edits!), "Edits saved")}>
                    Save edits
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={pending} onClick={() => setAskNote((v) => !v)}>
                  Draft again
                </Button>
                <Button size="sm" disabled={pending || dirty} title={dirty ? "Save your edits first" : undefined}
                  onClick={() => run(() => approveHighlights(projectId, month), "Approved")}>
                  Approve
                </Button>
              </>
            )}
            {status === "APPROVED" && (
              <Button size="sm" variant="outline" disabled={pending}
                onClick={() => run(() => unapproveHighlights(projectId, month), "Unapproved")}>
                Unapprove
              </Button>
            )}
          </div>
        </div>
        {(status === "NONE" || status === "FAILED" || askNote) && (
          <div className="flex flex-wrap items-end gap-2 border-t border-border/60 px-5 py-3">
            <label className="min-w-[16rem] flex-1">
              <span className="text-[12.5px] text-muted-foreground">Note for the draft (optional)</span>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="mt-1 text-[13px]"
                placeholder="For example: mention the new drain cleaning page went live" />
            </label>
            {askNote && (
              <div className="flex flex-col items-end gap-1">
                {hasSavedEdits && (
                  <span className="text-[12px] text-amber-600 dark:text-amber-400">
                    This replaces your saved edits.
                  </span>
                )}
                <Button size="sm" onClick={draft} disabled={pending}>
                  {hasSavedEdits ? "Replace edits and draft again" : "Draft again"}
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>

      {canEditNews && !hasFacts && (
        <Card className="!py-0">
          <div className="px-5 py-4">
            <h4 className="text-[14px] font-semibold">Google news for {label}</h4>
            <NewsEditor projectId={projectId} month={month} initial={news} onSaved={reload} />
          </div>
        </Card>
      )}

      {report && hasFacts && (
        <ReportCard
          report={report}
          editable={editable}
          edits={edits ?? undefined}
          onEdit={(b, v) => setEdits((e) => ({ ...(e ?? report.paragraphs), [b]: v || null }))}
          newsSlot={canEditNews ? <NewsEditor projectId={projectId} month={month} initial={report.industryUpdate} onSaved={reload} /> : undefined}
        />
      )}
    </div>
  );
}

function NewsEditor({
  projectId,
  month,
  initial,
  onSaved,
}: {
  projectId: string;
  month: string;
  initial: string | null;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(initial ?? "");
  const [pending, start] = useTransition();

  if (!editing) {
    return (
      <div className="mt-2 space-y-2">
        {initial ? (
          <p className="max-w-[72ch] whitespace-pre-line text-[13.5px] leading-relaxed text-muted-foreground">
            <Linkified text={initial} />
          </p>
        ) : (
          <p className="text-[13px] text-muted-foreground">No Google news for this month yet. It&apos;s shared by every client&apos;s report.</p>
        )}
        <Button size="sm" variant="outline" className="h-8" onClick={() => setEditing(true)}>
          Edit Google news
        </Button>
      </div>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} className="text-[13px]"
        placeholder="Google updates this month, with links. Every client's report shows this." />
      <div className="flex gap-2">
        <Button size="sm" disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await saveIndustryUpdate(projectId, month, text);
              if (!r.ok) return void toast.error(r.error);
              toast.success("Google news saved for every client");
              setEditing(false);
              onSaved();
            })
          }>
          Save for every client
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={pending}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
