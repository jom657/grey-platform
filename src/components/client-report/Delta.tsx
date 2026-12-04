import { fmtNumber, monthName } from "./format";

/** ▲ in the good colour, ▼ in the bad one; nothing when there's no earlier month to compare with. */
export function Delta({ value, prev, vs }: { value: number; prev: number | null; vs: string }) {
  if (prev === null) return null;
  const diff = value - prev;
  if (diff === 0) return <span className="text-sm text-muted-foreground">No change vs {monthName(vs)}</span>;
  const up = diff > 0;
  return (
    <span className={`text-sm font-semibold tabular-nums ${up ? "text-good" : "text-bad"}`}>
      {up ? "▲" : "▼"} {fmtNumber(Math.abs(diff))} <span className="font-normal text-muted-foreground">vs {monthName(vs)}</span>
    </span>
  );
}
