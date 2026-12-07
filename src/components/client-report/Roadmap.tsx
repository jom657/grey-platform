import type { ReportGoals } from "@/lib/reports/client-report";

/** The four steps of the plan, in order. One place for the labels (Overview's goal bar uses them too). */
export const PHASES = ["First 90 days", "Months 3 to 6", "Months 7 to 9", "Month 12 and on"] as const;

/** The 4-step plan as a real sequence: earlier steps done, the current one marked, later ones plain. A step with no text still shows its label. */
export function Roadmap({ goals }: { goals: ReportGoals }) {
  const { phase, month, monthOfPhase } = goals.progress;
  const texts = [goals.roadmap.d90, goals.roadmap.m3to6, goals.roadmap.m7to9, goals.roadmap.m12];
  return (
    <ol className="mt-4 grid gap-0">
      {PHASES.map((label, i) => {
        const state = i < phase ? "done" : i === phase ? "current" : "next";
        return (
          <li key={label} data-state={state} className="relative flex gap-3 pb-5 last:pb-0">
            <span className="flex flex-col items-center" aria-hidden>
              <span
                className={`mt-1 size-3.5 shrink-0 rounded-full border-2 ${
                  state === "next" ? "border-muted-foreground/60 bg-muted" : "border-[color:var(--report-accent)] bg-[color:var(--report-accent)]"
                } ${state === "current" ? "ring-4 ring-[color:var(--report-accent)]/20" : ""}`}
              />
              <span className="mt-1 w-px flex-1 bg-border" />
            </span>
            <div className="min-w-0">
              <p className={`text-[15px] font-semibold ${state === "next" ? "text-muted-foreground" : "text-foreground"}`}>
                {label}
                {state === "done" && <span className="sr-only"> (done)</span>}
              </p>
              {texts[i] && <p className="mt-0.5 max-w-[60ch] whitespace-pre-wrap text-[15px] text-foreground">{texts[i]}</p>}
              {state === "current" && (
                <p className="mt-1 text-sm font-medium text-[color:var(--report-accent)]">{`You're here: month ${phase === 0 ? `${monthOfPhase} of 3` : month}`}</p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
