import { fmtDay } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

/**
 * Upcoming tasks first, then the agency's plan as plain text; hidden when there's neither.
 * `subtitle` replaces "Updated {date}" (and the bare "What we're working on next").
 */
export function ComingUp({
  plan,
  tasks = [],
  bare = false,
  subtitle,
}: {
  plan: ClientReport["plan"];
  tasks?: ClientReport["comingUpTasks"];
  bare?: boolean;
  subtitle?: string;
}) {
  const hasPlan = !!plan && !!plan.body.trim();
  if (!hasPlan && tasks.length === 0) return null;
  const Wrap = bare ? "div" : "section";
  const sub = subtitle ?? (bare ? "What we're working on next" : hasPlan && plan ? `Updated ${fmtDay(plan.updatedAt)}` : null);
  return (
    <Wrap className={bare ? undefined : "report-card"}>
      <h2 className="text-[17px] font-semibold tracking-tight text-foreground">Coming up</h2>
      {sub && <p className="mb-3 mt-0.5 text-sm text-muted-foreground">{sub}</p>}
      {tasks.length > 0 && (
        <ul className={`divide-y divide-[color:var(--rp-line)] ${hasPlan ? "mb-4" : "mt-2"}`}>
          {tasks.map((t) => (
            <li key={t.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-[15px]">
              <span className="min-w-0 text-foreground">{t.title}</span>
              <span className="tabular-nums text-sm text-muted-foreground">Due {fmtDay(t.dueDate)}</span>
            </li>
          ))}
        </ul>
      )}
      {hasPlan && plan && <p className="max-w-[65ch] whitespace-pre-wrap text-[15px] leading-relaxed text-foreground">{plan.body}</p>}
    </Wrap>
  );
}
