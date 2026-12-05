import { fmtDay, fmtNumber } from "./format";

type Point = { day: string; n: number; prev: number | null };

const W = 600;
const H = 240;

/** Daily clicks: this month as a solid accent line over a soft area, last month dashed. Labels are HTML so the scaled svg never distorts text. */
export function SearchChart({ daily, label }: { daily: Point[]; label: string }) {
  if (daily.length < 2) return null;
  const max = Math.max(1, ...daily.flatMap((d) => [d.n, d.prev ?? 0]));
  const x = (i: number) => (i / (daily.length - 1)) * W;
  const y = (v: number) => H - (v / max) * (H - 8) - 4;
  const line = (vals: (number | null)[]) => {
    let d = "";
    vals.forEach((v, i) => {
      if (v === null) return;
      d += `${d && vals[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)} `;
    });
    return d.trim();
  };
  const cur = line(daily.map((d) => d.n));
  const hasPrev = daily.some((d) => d.prev !== null);
  const area = `${cur} L${W} ${H} L0 ${H} Z`;
  const mid = daily[Math.floor((daily.length - 1) / 2)];
  const grid = [0, 0.5, 1];
  return (
    <div>
      <div className="flex gap-2">
        <div className="relative h-60 w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground" aria-hidden="true">
          {grid.map((g) => (
            <span key={g} className="absolute right-0 -translate-y-1/2" style={{ top: `${(y(max * g) / H) * 100}%` }}>
              {fmtNumber(max * g)}
            </span>
          ))}
        </div>
        <div className="relative h-60 min-w-0 flex-1">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label} className="absolute inset-0 h-full w-full overflow-visible">
            {grid.map((g) => (
              <line key={g} x1={0} x2={W} y1={y(max * g)} y2={y(max * g)} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            ))}
            <path d={area} fill="var(--report-accent)" fillOpacity={0.1} stroke="none" />
            {hasPrev && (
              <path
                d={line(daily.map((d) => d.prev))}
                fill="none"
                stroke="var(--muted-foreground)"
                strokeWidth={1.5}
                strokeDasharray="5 4"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <path d={cur} fill="none" stroke="var(--report-accent)" strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      </div>
      <div className="ml-12 mt-1.5 flex justify-between text-xs text-muted-foreground">
        <span>{fmtDay(daily[0].day)}</span>
        <span>{fmtDay(mid.day)}</span>
        <span>{fmtDay(daily[daily.length - 1].day)}</span>
      </div>
    </div>
  );
}
