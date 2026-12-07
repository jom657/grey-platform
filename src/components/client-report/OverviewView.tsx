import { ComingUp } from "./ComingUp";
import { GoalProgress } from "./GoalProgress";
import { HeadlineStrip } from "./HeadlineStrip";
import { WhatImproved } from "./WhatImproved";
import { WorkDone } from "./WorkDone";
import { fmtDate, fmtDay, monthLabel, monthName, previousMonth } from "./format";
import type { LinkFor } from "./views";
import type { ClientReport } from "@/lib/reports/client-report";

const NO_DATA = <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted-foreground">No data for this month yet</p>;
const SECTION = "border-t border-border pt-8";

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

function NoteFromTeam({ body, brandName, at }: { body: string; brandName: string; at: string }) {
  return (
    <section className={SECTION}>
      <h2 className="mb-3 text-lg font-semibold text-foreground">A note from your team</h2>
      <blockquote className="max-w-[65ch] border-l-2 border-[color:var(--report-accent)] pl-4">
        <p className="whitespace-pre-wrap text-[15px] text-foreground">{body}</p>
        <footer className="mt-2 text-sm text-muted-foreground">
          {brandName}, {fmtDate(at)}
        </footer>
      </blockquote>
    </section>
  );
}

function ComingUpSection({ body }: { body: string }) {
  return (
    <section className={SECTION}>
      <h2 className="text-lg font-semibold text-foreground">Coming up</h2>
      <p className="mb-3 text-sm text-muted-foreground">What we&apos;re working on next</p>
      <p className="max-w-[65ch] whitespace-pre-wrap text-[15px] text-foreground">{body}</p>
    </section>
  );
}

/** The agency's published monthly report: its period, words, shown numbers and work, frozen at publish. */
function PublishedOverview({ report, published, linkFor }: { report: ClientReport; published: NonNullable<ClientReport["published"]>; linkFor: LinkFor }) {
  const workHref = linkFor({ month: report.month, view: "work" });
  const visible = report.workDone.items.length;
  const doneSubtitle = `${visible} ${visible === 1 ? "thing" : "things"} in ${monthName(report.month)}`;
  const improved = published.improved.filter((s) => s.trim());
  return (
    <div className="grid max-w-[980px] gap-8">
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">{published.periodLabel}</p>
        {report.verdict.trim() && <h1 className="report-serif text-[clamp(30px,5vw,48px)] leading-tight text-foreground">{report.verdict}</h1>}
        <HeadlineStrip headline={report.headline} />
        {published.summary.trim() && <p className="max-w-[65ch] whitespace-pre-wrap text-[15px] text-foreground">{published.summary}</p>}
      </div>
      {(improved.length > 0 || visible > 0) && (
        <div className={`grid gap-8 ${improved.length > 0 && visible > 0 ? "min-[760px]:grid-cols-2" : ""}`}>
          <WhatImproved improved={improved} subtitle="Compared with the period before" max={5} />
          <WorkDone workDone={report.workDone} subtitle={doneSubtitle} limit={4} seeAllHref={workHref} />
        </div>
      )}
      {report.goals?.goal && (
        <section className={SECTION}>
          <GoalProgress goals={report.goals} planHref={workHref} />
        </section>
      )}
      {published.comingUp.trim() && <ComingUpSection body={published.comingUp} />}
      {published.note.trim() && <NoteFromTeam body={published.note} brandName={report.agency.brandName} at={published.publishedAt} />}
    </div>
  );
}

/** The first thing a client sees: the verdict, the headline numbers, what improved, what we did, their goal. */
export function OverviewView({ report, linkFor }: { report: ClientReport; linkFor: LinkFor }) {
  if (report.published) return <PublishedOverview report={report} published={report.published} linkFor={linkFor} />;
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
    <div className="grid max-w-[980px] gap-8">
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">{periodLine(report)}</p>
        {report.verdict && <h1 className="report-serif text-[clamp(30px,5vw,48px)] leading-tight text-foreground">{report.verdict}</h1>}
        {live?.failed ? (
          <p className="text-muted-foreground">Couldn&apos;t load this month&apos;s numbers</p>
        ) : report.empty ? (
          NO_DATA
        ) : (
          <HeadlineStrip headline={report.headline} />
        )}
      </div>
      {(improved.length > 0 || visible > 0) && (
        <div className={`grid gap-8 ${improved.length > 0 && visible > 0 ? "min-[760px]:grid-cols-2" : ""}`}>
          <WhatImproved improved={improved} subtitle="Compared with the same days last month" />
          <WorkDone workDone={report.workDone} subtitle={doneSubtitle} limit={4} seeAllHref={workHref} />
        </div>
      )}
      {hasGoal && (
        <section className={SECTION}>
          <GoalProgress goals={report.goals} planHref={workHref} />
        </section>
      )}
      {(plan || tasks.length > 0) && (
        <section className={SECTION}>
          <ComingUp plan={plan} tasks={tasks} bare />
        </section>
      )}
      {note && <NoteFromTeam body={note.body} brandName={report.agency.brandName} at={note.createdAt} />}
    </div>
  );
}
