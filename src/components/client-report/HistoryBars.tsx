import { monthName } from "./format";

/** Six monthly bars, the last one (the current month) in the accent. A month with no stored data shows a dash and no bar. */
export function HistoryBars({ months }: { months: { month: string; n: number | null }[] }) {
  const max = Math.max(...months.map((m) => m.n ?? 0), 1);
  return (
    <div className="grid h-[150px] grid-cols-6 items-end gap-2.5">
      {months.map((m, i) => {
        const cur = i === months.length - 1;
        return (
          <div key={m.month} data-month={m.month} className={`flex h-full flex-col justify-end text-center text-[13px] ${cur ? "font-medium text-foreground" : "text-muted-foreground"}`}>
            <span className="mb-1 tabular-nums">{m.n === null ? "—" : Math.round(m.n).toLocaleString("en-US")}</span>
            {m.n !== null && (
              <i
                className={`mb-1.5 block rounded-t-md ${cur ? "bg-[color:var(--report-accent)]" : "bg-border"}`}
                style={{ height: `${Math.max(2, Math.round((m.n / max) * 100))}px` }}
              />
            )}
            {monthName(m.month).slice(0, 3)}
          </div>
        );
      })}
    </div>
  );
}
