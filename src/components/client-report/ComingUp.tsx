import { fmtDay } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

/** Upcoming tasks first, then the agency's plan as plain text; hidden when there's neither. */
export function ComingUp({ plan, tasks = [], bare = false }: { plan: ClientReport["plan"]; tasks?: ClientReport["comingUpTasks"]; bare?: boolean }) {
  const hasPlan = !!plan && !!plan.body.trim();
  if (!hasPlan && tasks.length === 0) return null;
  const Wrap = bare ? "div" : "section";
  return (
    <Wrap className={bare ? undefined : "rounded-2xl border border-border bg-card p-5"}>
      <h2 className="text-lg font-semibold text-foreground">Coming up</h2>
      {bare ? (
        <p className="mb-3 text-sm text-muted-foreground">What we&apos;re working on next</p>
      ) : (
        hasPlan && plan && <p className="mb-3 text-sm text-muted-foreground">Updated {fmtDay(plan.updatedAt)}</p>
      )}
      {tasks.length > 0 && (
        <ul className={`divide-y divide-border ${hasPlan ? "mb-4" : "mt-2"}`}>
          {tasks.map((t) => (
            <li key={t.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-[15px]">
              <span className="min-w-0 text-foreground">{t.title}</span>
              <span className="tabular-nums text-sm text-muted-foreground">Due {fmtDay(t.dueDate)}</span>
            </li>
          ))}
        </ul>
      )}
      {hasPlan && plan && <p className="whitespace-pre-wrap text-[15px] text-foreground">{plan.body}</p>}
    </Wrap>
  );
}
