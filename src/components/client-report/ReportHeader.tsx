import { ChevronDown, Download } from "lucide-react";
import { initialsOf } from "@/components/analytics/AnalyticsBand";
import { fmtDay, monthLabel } from "./format";
import { ReportThemeToggle } from "./ReportThemeToggle";
import type { LinkFor, ReportView } from "./views";
import type { ClientReport } from "@/lib/reports/client-report";

/**
 * The top of the report: a slim bar with the agency's brand and the tools (light/dark, Save as PDF), then the dark
 * band that names the client (initials tile in the agency accent, name, who it's from) with the month picker.
 * On a phone the picker drops to its own full-width row and its menu spans the band.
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
    `flex min-h-[44px] items-center gap-2 rounded-[10px] px-3 text-[15px] text-foreground ${selected ? "font-semibold" : ""}`;
  return (
    <header className="report-header grid gap-3">
      <div className="flex min-h-[44px] items-center gap-3">
        {agency.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- agency logo is an external URL
          <img src={agency.logoUrl} alt="" className="h-9 w-9 shrink-0 rounded-[10px] object-contain" />
        ) : (
          <span aria-hidden className="report-tile h-9 w-9 rounded-[10px] text-sm">
            {agency.brandName.trim().charAt(0).toUpperCase()}
          </span>
        )}
        <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-foreground">{agency.brandName}</p>
        <ReportThemeToggle />
        {pdf && (
          <a
            href={pdfHref}
            aria-label="Save as PDF"
            className="report-tool report-icon-btn an-press flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-full text-sm font-medium text-foreground min-[760px]:px-4"
          >
            <Download aria-hidden className="h-[18px] w-[18px] min-[760px]:h-4 min-[760px]:w-4" />
            <span className="max-[759px]:sr-only">Save as PDF</span>
          </a>
        )}
      </div>
      <div className="report-band relative flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:px-6 sm:py-5">
        <span aria-hidden className="report-tile h-12 w-12 text-base sm:h-[52px] sm:w-[52px] sm:text-[17px]">
          {initialsOf(client.name)}
        </span>
        <div className="min-w-0 flex-1 basis-[calc(100%-4rem)] min-[760px]:basis-auto">
          <p className="line-clamp-2 text-[19px] font-semibold leading-snug tracking-tight sm:text-[22px]">{client.name}</p>
          <p className="report-band-muted mt-0.5 text-sm">
            Your report from {agency.brandName}
            {live && <span className="tabular-nums">. Updated through {fmtDay(live.through)}</span>}
          </p>
        </div>
        {!analytics && (
          <details className="group w-full min-[760px]:relative min-[760px]:w-auto">
            <summary className="report-band-chip an-press flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 rounded-full px-4 text-[15px] font-medium [&::-webkit-details-marker]:hidden">
              {label}
              <ChevronDown aria-hidden className="h-4 w-4 opacity-70 transition-transform duration-150 group-open:rotate-180" />
            </summary>
            <ul className="report-menu absolute inset-x-3 z-30 mt-2 max-h-80 overflow-auto rounded-2xl p-1.5 text-foreground min-[760px]:inset-x-auto min-[760px]:right-0 min-[760px]:w-64">
              <li>
                <a href={monthHref("now")} className={item(thisMonth)}>This month</a>
              </li>
              {months.map((m) => (
                <li key={m}>
                  {publishedMonths.includes(m) ? (
                    <a href={monthHref(m)} className={item(!thisMonth && m === month)} data-published="">
                      <span className="flex-1">{monthLabel(m)}</span>
                      <span className="report-accent-ink rounded-full bg-[color:var(--rp-accent-soft)] px-2 py-0.5 text-xs font-medium">Report</span>
                    </a>
                  ) : (
                    <a href={monthHref(m)} className={item(!thisMonth && m === month)}>{monthLabel(m)}</a>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </header>
  );
}
