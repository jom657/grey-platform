import { Delta } from "./Delta";
import { fmtNumber, previousMonth } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

export function KpiTiles({ report }: { report: ClientReport }) {
  const prev = previousMonth(report.month);
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">Your numbers this month</h2>
      <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
        {report.kpis.map((k) => (
          <div key={k.key} className="rounded-xl border border-border p-3">
            <p className="text-[13px] text-muted-foreground">{k.label}</p>
            {k.value === null ? (
              <>
                <p className="text-2xl font-bold text-muted-foreground">—</p>
                <p className="text-[13px] text-muted-foreground">{k.reason}</p>
              </>
            ) : (
              <>
                <p className="text-2xl font-bold tabular-nums text-foreground">{fmtNumber(k.value)}</p>
                <Delta value={k.value} prev={k.prev} vs={prev} />
              </>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
