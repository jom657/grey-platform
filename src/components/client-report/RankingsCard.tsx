import { fmtNumber, monthName } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

const BUCKETS = [
  { key: "top3", label: "Top 3", color: "var(--chart-rank-1)" },
  { key: "top10", label: "4 to 10", color: "var(--chart-rank-2)" },
  { key: "top20", label: "11 to 20", color: "var(--chart-rank-3)" },
  { key: "rest", label: "Below 20", color: "var(--chart-rank-4)" },
] as const;

export function RankingsCard({ report }: { report: ClientReport }) {
  const r = report.rankings;
  if (!r) return null;
  const max = Math.max(1, ...r.weeks.map((w) => w.top3 + w.top10 + w.top20 + w.rest));
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">Where you show up on Google</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        {fmtNumber(r.top10)} searches in the top 10 ({fmtNumber(r.top3)} in the top 3)
        {r.gained > 0 ? `, ${fmtNumber(r.gained)} gained ${r.period ? `in ${r.period}` : "this month"}` : ""}.{" "}
        {r.period ? `Week by week, ${r.period.replace(/^the /, "")}.` : `Week by week in ${monthName(report.month)}.`}
      </p>
      <div className="flex h-28 items-end gap-3" role="img" aria-label="Searches by Google position, week by week">
        {r.weeks.map((w, i) => (
          <div key={i} className="flex h-full flex-1 flex-col-reverse overflow-hidden rounded-md">
            {BUCKETS.map((b) =>
              w[b.key] > 0 ? <div key={b.key} style={{ height: `${(w[b.key] / max) * 100}%`, background: b.color }} title={`${b.label}: ${w[b.key]}`} /> : null,
            )}
          </div>
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {BUCKETS.map((b) => (
          <li key={b.key} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: b.color }} />
            {b.label}
          </li>
        ))}
      </ul>
    </section>
  );
}
