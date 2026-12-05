// Searches by Google position, week by week (same buckets as the client report).
import type { Rankings } from "@/lib/reports/sections";
import { ChartCard } from "../source-primitives";

const BUCKETS = [
  { key: "top3", label: "Top 3", color: "var(--chart-rank-1)" },
  { key: "top10", label: "4 to 10", color: "var(--chart-rank-2)" },
  { key: "top20", label: "11 to 20", color: "var(--chart-rank-3)" },
  { key: "rest", label: "Below 20", color: "var(--chart-rank-4)" },
] as const;

const fmt = (n: number) => new Intl.NumberFormat("en-US").format(n);

export function KeywordRankingsCard({ data }: { data: Rankings }) {
  const max = Math.max(1, ...data.weeks.map((w) => w.top3 + w.top10 + w.top20 + w.rest));
  return (
    <ChartCard
      title="Keyword rankings"
      subtitle="Last 4 full weeks"
      right={
        <div className="flex gap-5 text-right">
          <div>
            <p className="text-[12.5px] text-muted-foreground">Top 3</p>
            <p className="text-[20px] font-bold tabular-nums">{fmt(data.top3)}</p>
          </div>
          <div>
            <p className="text-[12.5px] text-muted-foreground">Top 10</p>
            <p className="text-[20px] font-bold tabular-nums">{fmt(data.top10)}</p>
          </div>
        </div>
      }
    >
      <div className="flex h-32 items-end gap-3" role="img" aria-label="Searches by Google position, week by week">
        {data.weeks.map((w, i) => (
          <div key={i} className="flex h-full flex-1 flex-col-reverse overflow-hidden rounded-md">
            {BUCKETS.map((b) => (
              <div key={b.key} data-bucket={b.key} style={{ height: `${(w[b.key] / max) * 100}%`, background: b.color }} title={`${b.label}: ${w[b.key]}`} />
            ))}
          </div>
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground">
        {BUCKETS.map((b) => (
          <li key={b.key} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: b.color }} />
            {b.label}
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}
