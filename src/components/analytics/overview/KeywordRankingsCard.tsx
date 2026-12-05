// Tracked searches by Google position, week by week (same buckets as the client report).
// Bars show only the searches on Google's first two pages (positions 1 to 20): most tracked
// searches sit below 20 or get no impressions, and drawing them made every bar a pale block.
// Below 20 is given as a count instead.
import type { Rankings } from "@/lib/reports/sections";
import { ChartCard } from "../source-primitives";

const BUCKETS = [
  { key: "top3", label: "Top 3", color: "var(--chart-rank-1)" },
  { key: "top10", label: "4 to 10", color: "var(--chart-rank-2)" },
  { key: "top20", label: "11 to 20", color: "var(--chart-rank-3)" },
] as const;

const fmt = (n: number) => new Intl.NumberFormat("en-US").format(n);

function weekLabel(i: number, count: number): string {
  const ago = count - 1 - i;
  return ago === 0 ? "Last week" : ago === 1 ? "1 week before" : `${ago} weeks before`;
}

export function KeywordRankingsCard({ data }: { data: Rankings }) {
  const shown = (w: Rankings["weeks"][number]) => w.top3 + w.top10 + w.top20;
  const max = Math.max(1, ...data.weeks.map(shown));
  const last = data.weeks[data.weeks.length - 1];
  const tracked = last ? shown(last) + last.rest : 0;
  return (
    <ChartCard
      title="Keyword rankings"
      subtitle="Tracked searches on Google's first two pages, last 4 full weeks"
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
      <div className="flex gap-3" role="img" aria-label="Tracked searches in positions 1 to 20, week by week">
        {data.weeks.map((w, i) => (
          <div key={i} className="flex flex-1 flex-col items-stretch gap-1.5">
            <div className="flex h-32 flex-col justify-end">
              <p className="mb-1 text-center text-[12.5px] font-semibold tabular-nums text-foreground">{fmt(shown(w))}</p>
              <div className="flex flex-col-reverse overflow-hidden rounded-md" style={{ height: `${(shown(w) / max) * 100}%` }}>
                {BUCKETS.map((b) => (
                  <div
                    key={b.key}
                    data-bucket={b.key}
                    style={{ height: shown(w) ? `${(w[b.key] / shown(w)) * 100}%` : 0, background: b.color }}
                    title={`${b.label}: ${fmt(w[b.key])}`}
                  />
                ))}
              </div>
            </div>
            <p className="text-center text-[12px] text-muted-foreground">{weekLabel(i, data.weeks.length)}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground">
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {BUCKETS.map((b) => (
            <li key={b.key} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: b.color }} />
              {b.label}
            </li>
          ))}
        </ul>
        {last && (
          <p>
            Below 20 or not shown last week: {fmt(last.rest)} of {fmt(tracked)} tracked
            {data.gained > 0 ? ` · ${fmt(data.gained)} new in the top 10` : ""}
          </p>
        )}
      </div>
    </ChartCard>
  );
}
