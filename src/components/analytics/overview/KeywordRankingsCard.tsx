// Keyword positions: how many tracked searches sit in the top 3, on the first page and on the
// second page now vs 4 weeks ago, their average position, one bar for the share in each band,
// and the searches that moved most. Replaced four near-identical weekly stacked bars that said
// little (Jom, 2026-12-08).
import { TrendingDown, TrendingUp } from "lucide-react";
import type { RankMover, Rankings } from "@/lib/reports/sections";
import { ChartCard } from "../source-primitives";

const fmt = (n: number) => new Intl.NumberFormat("en-US").format(n);
/** Whole positions: a search's weekly average to a decimal reads as noise. */
const pos = (n: number) => String(Math.round(n));

/** A count's change, up is good. "—" when unchanged. */
function CountChange({ now, before }: { now: number; before: number }) {
  const d = now - before;
  if (d === 0) return <span className="an-trend">—</span>;
  return (
    <span className={`an-trend ${d > 0 ? "up" : "down"}`}>
      {d > 0 ? "+" : "−"}
      {fmt(Math.abs(d))}
    </span>
  );
}

/** A position's change, lower is better. `decimals`: 1 for the average, 0 for one search. */
function PositionChange({ now, before, decimals = 0 }: { now: number; before: number; decimals?: 0 | 1 }) {
  const d = Number((before - now).toFixed(decimals));
  if (d === 0) return <span className="an-trend">—</span>;
  const Icon = d > 0 ? TrendingUp : TrendingDown;
  return (
    <span className={`an-trend ${d > 0 ? "up" : "down"}`} title={d > 0 ? "Moved up" : "Moved down"}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {Math.abs(d).toFixed(decimals)}
    </span>
  );
}

function Stat({ label, value, change }: { label: string; value: string; change: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-[var(--an-sunk)] px-3 py-2.5">
      <p className="text-[12.5px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 flex items-baseline gap-2">
        <span className="text-[22px] font-bold tabular-nums">{value}</span>
        {change}
      </p>
    </div>
  );
}

function MoverList({ title, rows, empty }: { title: string; rows: RankMover[]; empty: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-[13px] font-semibold">{title}</p>
      {rows.length === 0 ? (
        <p className="border-t border-[var(--an-line)] py-2 text-[13px] text-muted-foreground">{empty}</p>
      ) : (
        <ul>
          {rows.map((m) => (
            <li key={m.query} className="flex items-center justify-between gap-3 border-t border-[var(--an-line)] py-1.5 text-[13px]" data-mover={m.query}>
              <span className="min-w-0 truncate" title={m.query}>
                {m.query}
              </span>
              <span className="flex shrink-0 items-center gap-2 tabular-nums">
                <span className="text-muted-foreground">
                  {pos(m.before)} → <span className="font-semibold text-foreground">{pos(m.now)}</span>
                </span>
                <PositionChange now={Math.round(m.now)} before={Math.round(m.before)} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const BANDS = [
  { key: "top3", label: "Top 3", color: "var(--chart-rank-1)" },
  { key: "rest10", label: "4 to 10", color: "var(--chart-rank-2)" },
  { key: "secondPage", label: "11 to 20", color: "var(--chart-rank-3)" },
  { key: "below", label: "Below 20 or not shown", color: "var(--an-sunk)" },
] as const;

export function KeywordRankingsCard({ data }: { data: Rankings }) {
  const share = {
    top3: data.top3,
    rest10: data.top10 - data.top3,
    secondPage: data.secondPage,
    below: Math.max(0, data.tracked - data.top10 - data.secondPage),
  };
  const total = Math.max(1, data.tracked);
  return (
    <ChartCard title="Keyword positions" subtitle={`Your top ${fmt(data.tracked)} searches on Google, last week vs 4 weeks before`}>
      <div className="grid grid-cols-2 gap-2.5 min-[900px]:grid-cols-4">
        <Stat label="Top 3" value={fmt(data.top3)} change={<CountChange now={data.top3} before={data.before.top3} />} />
        <Stat label="First page" value={fmt(data.top10)} change={<CountChange now={data.top10} before={data.before.top10} />} />
        <Stat label="Second page" value={fmt(data.secondPage)} change={<span className="an-trend">{fmt(data.before.secondPage)} before</span>} />
        <Stat
          label="Average position"
          value={data.avgPosition ? data.avgPosition.now.toFixed(1) : "—"}
          change={data.avgPosition ? <PositionChange now={data.avgPosition.now} before={data.avgPosition.before} decimals={1} /> : null}
        />
      </div>

      <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-[var(--an-sunk)]" role="img" aria-label={BANDS.map((b) => `${b.label}: ${share[b.key]}`).join(", ")}>
        {BANDS.map((b) =>
          share[b.key] > 0 ? (
            <div key={b.key} data-band={b.key} className="an-bar-x h-full" style={{ width: `${(share[b.key] / total) * 100}%`, background: b.color }} title={`${b.label}: ${fmt(share[b.key])}`} />
          ) : null,
        )}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground">
        {BANDS.map((b) => (
          <li key={b.key} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm ring-1 ring-inset ring-[var(--an-line)]" style={{ background: b.color }} />
            {b.label} <span className="tabular-nums">{fmt(share[b.key])}</span>
          </li>
        ))}
      </ul>

      <div className="mt-4 grid grid-cols-1 gap-4 min-[900px]:grid-cols-2">
        <MoverList title="Moved up" rows={data.movedUp} empty="No search moved up a full position" />
        <MoverList title="Moved down" rows={data.movedDown} empty="No search moved down a full position" />
      </div>
    </ChartCard>
  );
}
