// Search clicks in the client's first full month next to the last full month.
import type { ClientHighlights } from "@/actions/analytics";
import { monthName } from "@/components/client-report/format";
import { ChartCard } from "../source-primitives";

const fmt = (n: number) => new Intl.NumberFormat("en-US").format(n);

export function BeforeAfterCard({ data }: { data: NonNullable<ClientHighlights["beforeAfter"]> }) {
  const up = data.to >= data.from;
  return (
    <ChartCard title="Before vs after" subtitle={`Monthly, since ${monthName(data.fromMonth)}`}>
      <p className="text-[14px] text-muted-foreground">Search clicks per month</p>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-3 text-[30px] font-bold tabular-nums tracking-tight">
        <span className="text-muted-foreground">{fmt(data.from)}</span>
        <span className="text-[20px] font-medium text-muted-foreground" aria-hidden="true">→</span>
        <span className={up ? "text-[var(--an-up)]" : "text-foreground"}>{fmt(data.to)}</span>
      </p>
      <p className="mt-1 text-[13px] text-muted-foreground">
        {monthName(data.fromMonth)} → {monthName(data.toMonth)}
      </p>
    </ChartCard>
  );
}
