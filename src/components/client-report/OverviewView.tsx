import { ComingUp } from "./ComingUp";
import { GoalProgress } from "./GoalProgress";
import { CustomersSection, FoundSection, ValueSection, type QuestionWords } from "./OverviewQuestions";
import { WhatImproved } from "./WhatImproved";
import { WorkDone } from "./WorkDone";
import { fmtDate, fmtDay, monthLabel, monthName, previousMonth } from "./format";
import type { LinkFor } from "./views";
import type { ClientReport } from "@/lib/reports/client-report";
import type { MapGridView } from "@/lib/map-grids/types";

/** The map summary that goes inside "Found on Google" on screen (the PDF keeps its own heatmaps). */
export type OverviewMap = { grids: MapGridView[] | undefined; href: string };

const NO_DATA = <p className="report-well mt-2 py-8 text-center text-muted-foreground">No data for this month yet</p>;
const SECTION = "report-card";
/** The verdict sits on the panel itself, above the cards: the one large, serif moment of the page. */
const INTRO = "grid gap-3 px-2 pb-3 pt-4 sm:px-4 sm:pb-5 sm:pt-6";
const VERDICT = "report-serif max-w-[22ch] text-[clamp(32px,6.4vw,54px)] leading-[1.04] text-foreground";
const LEAD = "max-w-[62ch] whitespace-pre-wrap text-[16px] leading-relaxed text-foreground/85";

function periodLine(report: ClientReport): string | null {
  const { live, liveFallback } = report;
  const before = monthName(previousMonth(report.month));
  if (live) return `${live.currentLabel}, compared with the same days in ${before}`;
  if (liveFallback) {
    return liveFallback.startsOn
      ? `This month starts showing on ${fmtDay(liveFallback.startsOn)}. Here is last month's report.`
      : "This month's numbers will show once your data arrives. Here is last month's report.";
  }
  return `${monthLabel(report.month)}, compared with ${before}`;
}

const PERIOD_WORDS: QuestionWords = { compare: "vs the period before", lastYear: "Same period last year", newIn: "this period", since: "since the start of the period" };
const monthWords = (month: string): QuestionWords => ({
  compare: `vs ${monthName(previousMonth(month))}`,
  lastYear: "Same month last year",
  newIn: "this month",
  since: "since the start of the month",
});

/** Your customers, Worth it, Found on Google: each left out when it has nothing. */
function Questions({ report, words, map }: { report: ClientReport; words: QuestionWords; map?: OverviewMap }) {
  const q = report.questions ?? null;
  return (
    <>
      {q?.customers && <CustomersSection q={q.customers} words={words} />}
      {q?.value && <ValueSection q={q.value} />}
      <FoundSection q={q?.found} words={words} grids={map?.grids} mapHref={map?.href} ai={report.aiVisibility} />
    </>
  );
}

function NoteFromTeam({ body, brandName, at }: { body: string; brandName: string; at: string }) {
  return (
    <section className={SECTION}>
      <h2 className="mb-3 text-[17px] font-semibold tracking-tight text-foreground">A note from your team</h2>
      <blockquote className="max-w-[65ch]">
        <p className="report-serif whitespace-pre-wrap text-[20px] leading-snug text-foreground">{body}</p>
        <footer className="mt-3 text-sm text-muted-foreground">
          {brandName}, {fmtDate(at)}
        </footer>
      </blockquote>
    </section>
  );
}

function ComingUpSection({ body }: { body: string }) {
  return (
    <section className={SECTION}>
      <h2 className="text-[17px] font-semibold tracking-tight text-foreground">Coming up</h2>
      <p className="mb-3 mt-0.5 text-sm text-muted-foreground">What we&apos;re working on next</p>
      <p className="max-w-[65ch] whitespace-pre-wrap text-[15px] text-foreground">{body}</p>
    </section>
  );
}

/** The agency's published monthly report: its period, words, shown numbers and work, frozen at publish. */
function PublishedOverview({ report, published, linkFor, map }: { report: ClientReport; published: NonNullable<ClientReport["published"]>; linkFor: LinkFor; map?: OverviewMap }) {
  const workHref = linkFor({ month: report.month, view: "work" });
  const visible = report.workDone.items.length;
  const doneSubtitle = `${visible} ${visible === 1 ? "thing" : "things"} in ${monthName(report.month)}`;
  const improved = published.improved.filter((s) => s.trim());
  return (
    <div className="grid grid-cols-1 gap-3 sm:gap-4">
      <div className={INTRO}>
        {report.verdict.trim() && <h1 className={VERDICT}>{report.verdict}</h1>}
        <p className="text-sm tabular-nums text-muted-foreground">{published.periodLabel}</p>
        {published.summary.trim() && <p className={`${LEAD} mt-1`}>{published.summary}</p>}
      </div>
      <Questions report={report} words={PERIOD_WORDS} map={map} />
      {(improved.length > 0 || visible > 0) && (
        <div className={`grid grid-cols-1 items-start gap-3 sm:gap-4 ${improved.length > 0 && visible > 0 ? "min-[760px]:grid-cols-2" : ""}`}>
          <WhatImproved improved={improved} subtitle="Compared with the period before" max={5} />
          <WorkDone workDone={report.workDone} subtitle={doneSubtitle} limit={4} seeAllHref={workHref} />
        </div>
      )}
      {report.goals?.goal && <GoalProgress goals={report.goals} planHref={workHref} />}
      {published.comingUp.trim() && <ComingUpSection body={published.comingUp} />}
      {published.note.trim() && <NoteFromTeam body={published.note} brandName={report.agency.brandName} at={published.publishedAt} />}
    </div>
  );
}

/** The first thing a client sees: the verdict, their customers, value and visibility, what improved, what we did, their goal. */
export function OverviewView({ report, linkFor, map }: { report: ClientReport; linkFor: LinkFor; map?: OverviewMap }) {
  if (report.published) return <PublishedOverview report={report} published={report.published} linkFor={linkFor} map={map} />;
  const { live, liveFallback, notes } = report;
  const thisMonth = !!live || !!liveFallback;
  const workHref = linkFor({ month: thisMonth ? "now" : report.month, view: "work" });
  const visible = report.workDone.items.filter((i) => !i.hidden).length;
  const total = visible + report.workDone.more;
  const doneSubtitle = `${total} ${total === 1 ? "thing" : "things"} ${thisMonth ? "so far" : `in ${monthName(report.month)}`}`;
  const note = [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const plan = thisMonth && report.plan && report.plan.body.trim() ? report.plan : null;
  const tasks = thisMonth ? report.comingUpTasks : [];
  const improved = live ? live.improved : [];
  const hasGoal = !!report.goals?.goal;
  return (
    <div className="grid grid-cols-1 gap-3 sm:gap-4">
      <div className={INTRO}>
        {report.verdict && <h1 className={VERDICT}>{report.verdict}</h1>}
        <p className="max-w-[62ch] text-sm text-muted-foreground">{periodLine(report)}</p>
        {live?.failed ? <p className="text-muted-foreground">Couldn&apos;t load this month&apos;s numbers</p> : report.empty && !report.questions ? NO_DATA : null}
      </div>
      <Questions report={report} words={monthWords(report.month)} map={map} />
      {(improved.length > 0 || visible > 0) && (
        <div className={`grid grid-cols-1 items-start gap-3 sm:gap-4 ${improved.length > 0 && visible > 0 ? "min-[760px]:grid-cols-2" : ""}`}>
          <WhatImproved improved={improved} subtitle="Compared with the same days last month" />
          <WorkDone workDone={report.workDone} subtitle={doneSubtitle} limit={4} seeAllHref={workHref} />
        </div>
      )}
      {hasGoal && <GoalProgress goals={report.goals} planHref={workHref} />}
      {(plan || tasks.length > 0) && (
        <section className={SECTION}>
          <ComingUp plan={plan} tasks={tasks} bare />
        </section>
      )}
      {note && <NoteFromTeam body={note.body} brandName={report.agency.brandName} at={note.createdAt} />}
    </div>
  );
}
