import { Delta } from "./Delta";
import { fmtNumber, monthLabel, previousMonth } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

const tile = "rounded-2xl border border-border bg-card p-5";

export function HeroRow({ report }: { report: ClientReport }) {
  const { beforeAfter, calls, third } = report.hero;
  if (!beforeAfter && !calls && !third) return null;
  const prev = previousMonth(report.month);
  return (
    <section className="grid gap-4 md:grid-cols-[1.3fr_1fr_1fr]">
      {beforeAfter && (
        <div className={tile}>
          <p className="text-[15px] text-muted-foreground">Search clicks, since {monthLabel(beforeAfter.fromMonth)}</p>
          <p className="my-2 text-5xl font-bold leading-none tracking-tight tabular-nums text-[color:var(--report-accent)]">
            <span className="text-3xl font-medium text-muted-foreground">{fmtNumber(beforeAfter.from)}</span> → {fmtNumber(beforeAfter.to)}
          </p>
          <p className="text-[15px] text-muted-foreground">From Google Search Console, per month</p>
        </div>
      )}
      {calls && (
        <div className={tile}>
          <p className="text-[15px] text-muted-foreground">Calls from your Google profile</p>
          <p className="my-2 text-4xl font-bold tabular-nums text-foreground">{fmtNumber(calls.value)}</p>
          <Delta value={calls.value} prev={calls.prev} vs={prev} />
        </div>
      )}
      {third && (
        <div className={tile}>
          <p className="text-[15px] text-muted-foreground">{third.label}</p>
          <p className="my-2 text-4xl font-bold tabular-nums text-foreground">{fmtNumber(third.value)}</p>
          <Delta value={third.value} prev={third.prev} vs={prev} />
        </div>
      )}
    </section>
  );
}
