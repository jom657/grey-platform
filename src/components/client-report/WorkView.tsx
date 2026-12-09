import { ComingUp } from "./ComingUp";
import { Roadmap } from "./Roadmap";
import { WorkDone } from "./WorkDone";
import { fmtDate, monthName } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}, ${day.slice(0, 4)}`;

/** The plan and work page: the goal, the 4-step plan and strategy beside the work done by week, then coming up and the notes. */
export function WorkView({ report, today }: { report: ClientReport; today?: string }) {
  const { live, liveFallback, goals, notes } = report;
  const thisMonth = !!live || !!liveFallback;
  const now = today ?? new Date().toISOString().slice(0, 10);
  const goal = goals?.goal ?? null;
  // No written goal, no plan section (the spec): then only Work done and Coming up show.
  const hasPlan = !!goals && !!goal;
  const workTitle = thisMonth ? "Work done so far this month" : `Work done in ${monthName(report.month)}`;
  const doneSubtitle = thisMonth ? "So far this month, newest first" : `${monthName(report.month)}, newest first`;
  const { published } = report;
  // A published report shows its own Coming up and note, frozen at publish; the live month shows the plan and every note.
  const livePlan = thisMonth && report.plan && report.plan.body.trim() ? report.plan : null;
  const plan = published ? (published.comingUp.trim() ? { body: published.comingUp, updatedAt: published.publishedAt } : null) : livePlan;
  const sortedNotes = published
    ? published.note.trim() ? [{ body: published.note, createdAt: published.publishedAt }] : []
    : [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Upcoming tasks belong to the live month only; a published report keeps its frozen Coming up text.
  const tasks = thisMonth && !published ? report.comingUpTasks : [];
  const hasWork = report.workDone.items.some((i) => !i.hidden);
  return (
    <div className="grid grid-cols-1 gap-3 sm:gap-4">
      <div className="grid gap-3 px-2 pb-3 pt-4 sm:px-4 sm:pb-5 sm:pt-6">
        {goal ? (
          <h1 className="report-serif max-w-[22ch] text-[clamp(30px,5.6vw,48px)] leading-[1.05] text-foreground">{goal}</h1>
        ) : (
          <h1 className="text-[clamp(26px,4vw,36px)] font-semibold leading-tight tracking-tight text-foreground">{workTitle}</h1>
        )}
        <p className="text-sm text-muted-foreground">Your plan, and everything we&apos;ve done for it</p>
      </div>
      {(hasPlan || hasWork) && (
        <div className={`grid grid-cols-1 items-start gap-3 sm:gap-4 ${hasPlan && hasWork ? "min-[900px]:grid-cols-2" : ""}`}>
          {hasPlan && goals && (
            <section className="report-card">
              <h2 className="text-[17px] font-semibold tracking-tight text-foreground">The plan</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">Started {longDate(goals.startedOn)}</p>
              <Roadmap goals={goals} />
              {goals.strategy && (
                <>
                  <h3 className="mt-6 border-t border-[color:var(--rp-line)] pt-5 text-[15px] font-semibold text-foreground">How we&apos;ll get there</h3>
                  <p className="mt-1 max-w-[60ch] whitespace-pre-wrap text-[15px] leading-relaxed text-foreground">{goals.strategy}</p>
                </>
              )}
            </section>
          )}
          {hasWork && <WorkDone workDone={report.workDone} subtitle={doneSubtitle} title="Work done" today={thisMonth ? now : undefined} />}
        </div>
      )}
      <ComingUp plan={plan} tasks={tasks} subtitle={published ? "What we're working on next" : undefined} />
      {sortedNotes.length > 0 && (
        <section className="report-card grid gap-5">
          <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{published ? "A note from your team" : "Notes from your team"}</h2>
          {sortedNotes.map((n) => (
            <blockquote key={n.createdAt + n.body} className="max-w-[65ch] border-t border-[color:var(--rp-line)] pt-4 first-of-type:border-t-0 first-of-type:pt-0">
              <p className="report-serif whitespace-pre-wrap text-[20px] leading-snug text-foreground">{n.body}</p>
              <footer className="mt-3 text-sm text-muted-foreground">
                {report.agency.brandName}, {fmtDate(n.createdAt)}
              </footer>
            </blockquote>
          ))}
        </section>
      )}
    </div>
  );
}
