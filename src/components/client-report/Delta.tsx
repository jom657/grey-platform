import { fmtNumber, monthName } from "./format";

/**
 * ▲ / ▼ in the good or bad colour (a fall is good when `lowerIsBetter`); nothing when there's no
 * earlier figure, "No change" when the change rounds to 0. `vs` is the month compared with; without it the change shows alone (the card says
 * what it is compared with). `percent` shows the change as a percentage of `prev`.
 */
export function Delta({
  value,
  prev,
  vs,
  lowerIsBetter = false,
  percent = false,
  format = fmtNumber,
}: {
  value: number;
  prev: number | null;
  vs?: string;
  lowerIsBetter?: boolean;
  percent?: boolean;
  format?: (n: number) => string;
}) {
  if (prev === null) return null;
  const diff = value - prev;
  const suffix = vs ? <span className="font-normal text-muted-foreground"> vs {monthName(vs)}</span> : null;
  const noChange = <span className="text-sm text-muted-foreground">No change{vs ? ` vs ${monthName(vs)}` : ""}</span>;
  if (diff === 0) return noChange;
  const up = diff > 0;
  const good = up !== lowerIsBetter;
  const pct = prev > 0 ? Math.round((Math.abs(diff) / prev) * 100) : null;
  const amount = percent && pct !== null ? (pct > 999 ? "more than 10×" : `${pct}%`) : format(Math.abs(diff));
  // A change too small to show ("0%", "$0") reads as no change, never an arrow.
  if (!/[1-9]/.test(amount)) return noChange;
  return (
    <span className={`text-sm font-semibold tabular-nums ${good ? "text-good" : "text-bad"}`}>
      {up ? "▲" : "▼"} {amount}
      {suffix}
    </span>
  );
}
