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
    <div className="grid max-w-[1040px] gap-8">
      <div className="grid gap-2">
        <p className="text-sm text-muted-foreground">Your plan, and everything we&apos;ve done for it</p>
        {goal ? (
          <h1 className="report-serif text-[clamp(28px,4.4vw,44px)] leading-tight text-foreground">{goal}</h1>
        ) : (
          <h1 className="text-[clamp(24px,3.6vw,34px)] font-semibold leading-tight text-foreground">{workTitle}</h1>
        )}
      </div>
      {(hasPlan || hasWork) && (
        <div className={`grid items-start gap-8 ${hasPlan && hasWork ? "min-[760px]:grid-cols-2" : ""}`}>
          {hasPlan && goals && (
            <div>
              <h2 className="text-lg font-semibold text-foreground">The plan</h2>
              <p className="text-sm text-muted-foreground">Started {longDate(goals.startedOn)}</p>
              <Roadmap goals={goals} />
              {goals.strategy && (
                <>
                  <h2 className="mt-6 text-lg font-semibold text-foreground">How we&apos;ll get there</h2>
                  <p className="mt-1 max-w-[60ch] whitespace-pre-wrap text-[15px] text-foreground">{goals.strategy}</p>
                </>
              )}
            </div>
          )}
          {hasWork && <WorkDone workDone={report.workDone} subtitle={doneSubtitle} title="Work done" today={thisMonth ? now : undefined} />}
        </div>
      )}
      <ComingUp plan={plan} tasks={tasks} subtitle={published ? "What we're working on next" : undefined} />
      {sortedNotes.length > 0 && (
        <section className="grid gap-3">
          <h2 className="text-lg font-semibold text-foreground">{published ? "A note from your team" : "Notes from your team"}</h2>
          {sortedNotes.map((n) => (
            <blockquote key={n.createdAt + n.body} className="max-w-[65ch] border-l-2 border-[color:var(--report-accent)] pl-4">
              <p className="whitespace-pre-wrap text-[15px] text-foreground">{n.body}</p>
              <footer className="mt-2 text-sm text-muted-foreground">
                {report.agency.brandName}, {fmtDate(n.createdAt)}
              </footer>
            </blockquote>
          ))}
        </section>
      )}
    </div>
  );
}
