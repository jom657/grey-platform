import { Download } from "lucide-react";
import { fmtDay, monthLabel } from "./format";
import { ReportThemeToggle } from "./ReportThemeToggle";
import type { LinkFor, ReportView } from "./views";
import type { ClientReport } from "@/lib/reports/client-report";

/**
 * `pdf: false` hides "Save as PDF" (the in-app preview, where printing would include the app around it).
 * The month picker marks months with a published report. It is hidden on Analytics, which is always live.
 */
export function ReportHeader({ report, view, linkFor, pdf = true }: { report: ClientReport; view: ReportView; linkFor: LinkFor; pdf?: boolean }) {
  const monthHref = (m: string) => linkFor({ month: m, view });
  const { agency, client, month, months, live, liveFallback, publishedMonths } = report;
  const thisMonth = !!live || !!liveFallback;
  const analytics = view === "analytics";
  const label = live ? "This month" : liveFallback ? "Last month" : monthLabel(month);
  // The PDF keeps the chosen month; from Analytics (no month) it opens the default report.
  const pdfHref = `${linkFor(analytics ? { view: "all" } : { month: thisMonth ? "now" : month, view: "all" })}&print=1`;
  const item = (selected: boolean) =>
    `flex min-h-[44px] items-center gap-2 rounded-lg px-3 text-sm text-foreground hover:bg-muted ${selected ? "font-semibold underline decoration-[color:var(--report-accent)] decoration-2 underline-offset-4" : ""}`;
  return (
    <header className="report-header flex flex-wrap items-center gap-2 border-b border-border bg-card px-5 py-4 min-[760px]:gap-3.5 sm:px-7">
      {agency.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- agency logo is an external URL
        <img src={agency.logoUrl} alt="" className="h-10 w-10 rounded-[10px] object-contain" />
      ) : (
        <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[color:var(--report-accent)] font-bold text-white">
          {agency.brandName.trim().charAt(0).toUpperCase()}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[17px] font-semibold text-foreground">{client.name}</p>
        <p className="truncate text-sm text-muted-foreground">Your report from {agency.brandName}</p>
      </div>
      {live && <p className="order-last w-full text-sm tabular-nums text-muted-foreground min-[760px]:order-none min-[760px]:w-auto">Updated through {fmtDay(live.through)}</p>}
      {!analytics && (
        <details className="relative">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center rounded-full border border-border px-3.5 text-sm text-foreground">
            {label} <span aria-hidden>▾</span>
          </summary>
          <ul className="absolute right-0 z-10 mt-1 max-h-72 w-56 overflow-auto rounded-xl border border-border bg-card p-1 shadow-md">
            <li>
              <a href={monthHref("now")} className={item(thisMonth)}>This month</a>
            </li>
            {months.map((m) => (
              <li key={m}>
                {publishedMonths.includes(m) ? (
                  <a href={monthHref(m)} className={item(!thisMonth && m === month)} data-published="">
                    <span className="flex-1">{monthLabel(m)}</span>
                    <span className="text-xs font-normal text-muted-foreground">Report</span>
                  </a>
                ) : (
                  <a href={monthHref(m)} className={item(!thisMonth && m === month)}>{monthLabel(m)}</a>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <ReportThemeToggle />
      {pdf && (
        <a href={pdfHref} aria-label="Save as PDF" className="report-tool flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-border text-sm text-foreground hover:bg-muted min-[760px]:px-3.5">
          <Download aria-hidden className="h-4 w-4 min-[760px]:hidden" />
          <span className="max-[759px]:sr-only">Save as PDF</span>
        </a>
      )}
    </header>
  );
}
