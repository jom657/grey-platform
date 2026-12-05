import { fmtDay, monthLabel } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

/** "now" is This month: no month in the link. */
const defaultMonthHref = (m: string) => (m === "now" ? "?" : `?month=${m}`);

export function ReportHeader({ report, monthHref = defaultMonthHref }: { report: ClientReport; monthHref?: (month: string) => string }) {
  const { agency, client, month, months, live, liveFallback } = report;
  const thisMonth = !!live || !!liveFallback;
  const label = live ? "This month" : liveFallback ? "Last month" : monthLabel(month);
  const item = (selected: boolean) =>
    `block rounded-lg px-3 py-1.5 text-sm hover:bg-muted ${selected ? "font-semibold text-[color:var(--report-accent)]" : "text-foreground"}`;
  return (
    <header className="flex flex-wrap items-center gap-3.5 border-b border-border bg-card px-5 py-4 sm:px-7">
      {agency.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- agency logo is an external URL
        <img src={agency.logoUrl} alt="" className="h-10 w-10 rounded-[10px] object-contain" />
      ) : (
        <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[color:var(--report-accent)] font-bold text-white">
          {agency.brandName.trim().charAt(0).toUpperCase()}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[17px] font-semibold text-foreground">{client.name}</h1>
        <p className="text-sm text-muted-foreground">Prepared by {agency.brandName}</p>
      </div>
      {live && <p className="text-sm tabular-nums text-muted-foreground">Updated through {fmtDay(live.through)}</p>}
      <details className="relative">
        <summary className="cursor-pointer list-none rounded-full border border-border px-3.5 py-2 text-sm text-foreground">
          {label} <span aria-hidden>▾</span>
        </summary>
        <ul className="absolute right-0 z-10 mt-1 max-h-72 w-48 overflow-auto rounded-xl border border-border bg-card p-1 shadow-md">
          <li>
            <a href={monthHref("now")} className={item(thisMonth)}>This month</a>
          </li>
          {months.map((m) => (
            <li key={m}>
              <a href={monthHref(m)} className={item(!thisMonth && m === month)}>{monthLabel(m)}</a>
            </li>
          ))}
        </ul>
      </details>
    </header>
  );
}
