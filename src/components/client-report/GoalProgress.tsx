import type { ReportGoals } from "@/lib/reports/client-report";

const PHASES = ["First 90 days", "Months 3 to 6", "Months 7 to 9", "Month 12 and on"] as const;

/** The client's goal and where they are on the four-step plan. Hidden until the agency has written a goal. */
export function GoalProgress({ goals, planHref }: { goals: ReportGoals | null; planHref: string }) {
  if (!goals || !goals.goal) return null;
  const { phase, fill, monthOfPhase, month } = goals.progress;
  return (
    <div className="rounded-2xl border border-border bg-card p-5 sm:p-6">
      <h2 className="text-lg font-semibold text-foreground">Where we are with your goal</h2>
      <p className="report-serif mt-3 text-2xl leading-snug text-foreground">{goals.goal}</p>
      <ol className="mt-5 grid gap-3 min-[760px]:grid-cols-4">
        {PHASES.map((label, i) => {
          const width = i < phase ? 100 : i === phase ? Math.round(fill * 100) : 0;
          const current = i === phase;
          return (
            <li key={label} className={`text-sm ${current ? "font-medium text-foreground" : "text-muted-foreground"}`}>
              <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-[color:var(--report-accent)]" style={{ width: `${width}%` }} />
              </div>
              {current ? `${label}: month ${i === 3 ? month : monthOfPhase}` : label}
            </li>
          );
        })}
      </ol>
      <a href={planHref} className="mt-4 inline-flex min-h-11 items-center text-sm font-medium text-[color:var(--report-accent)] underline underline-offset-2">
        See the plan
      </a>
    </div>
  );
}
