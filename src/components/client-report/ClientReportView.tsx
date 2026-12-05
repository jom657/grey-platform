import type { CSSProperties, ReactNode } from "react";
import { AnalyticsView } from "./AnalyticsView";
import { OverviewView } from "./OverviewView";
import { PrintOnLoad } from "./PrintOnLoad";
import { ReportHeader } from "./ReportHeader";
import { ReportTabs } from "./ReportTabs";
import { WorkView } from "./WorkView";
import type { LinkFor, ReportView } from "./views";
import type { ClientReport } from "@/lib/reports/client-report";

/** The whole report. The agency accent is the only colour set here (as --report-accent); the rest are tokens. */
export function ClientReportView({
  report,
  view,
  linkFor,
  footer,
  print,
}: {
  report: ClientReport;
  view: ReportView;
  linkFor: LinkFor;
  /** Extra controls under the report (signed-in clients only: sign out, other reports). Never on /r/. */
  footer?: ReactNode;
  /** Open the print dialog once on load (the all-views "Save as PDF" page). */
  print?: boolean;
}) {
  const month = report.live || report.liveFallback ? "now" : report.month;
  const all = view === "all";
  // A view with nothing to show gets no section: an empty one would still force a printed page break (a blank page).
  const analytics = all || view === "analytics" ? AnalyticsView({ report, all }) : null;
  return (
    <main className="client-report h-screen overflow-auto bg-background text-foreground" style={{ "--report-accent": report.agency.accent } as CSSProperties}>
      {print && <PrintOnLoad />}
      <div className="mx-auto max-w-[1180px]">
        <ReportHeader report={report} view={view} linkFor={linkFor} />
        {!all && <ReportTabs view={view} month={month} linkFor={linkFor} />}
        <div className={`report-rise grid gap-4 px-5 py-6 sm:px-7 ${all ? "" : "report-pad-bottom"}`}>
          {(all || view === "overview") && (
            <section className="report-view grid gap-4">
              <OverviewView report={report} linkFor={linkFor} />
            </section>
          )}
          {analytics && <section className="report-view grid gap-4">{analytics}</section>}
          {(all || view === "work") && (
            <section className="report-view grid gap-4">
              <WorkView report={report} />
            </section>
          )}
          <p className={footer ? "text-center text-sm text-muted-foreground" : "pb-4 text-center text-sm text-muted-foreground"}>Prepared by {report.agency.brandName}</p>
          {footer && <div className="flex flex-wrap items-center justify-center gap-4 pb-4">{footer}</div>}
        </div>
      </div>
    </main>
  );
}
