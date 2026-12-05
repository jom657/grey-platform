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
  embedded,
}: {
  report: ClientReport;
  view: ReportView;
  linkFor: LinkFor;
  /** Extra controls under the report (signed-in clients only: sign out, other reports). Never on /r/. */
  footer?: ReactNode;
  /** Open the print dialog once on load (the all-views "Save as PDF" page). Ignored when embedded. */
  print?: boolean;
  /** Inside the app's own scroll container (the preview pages): no <main>, no viewport height, no own scroll, no "Save as PDF" (it would print the app around it; the client's own link makes the PDF). */
  embedded?: boolean;
}) {
  const month = report.live || report.liveFallback ? "now" : report.month;
  const all = view === "all";
  // A view with nothing to show gets no section: an empty one would still force a printed page break (a blank page).
  const analytics = all || view === "analytics" ? AnalyticsView({ report, all }) : null;
  const Root = embedded ? "div" : "main";
  return (
    <Root className={`client-report bg-background text-foreground${embedded ? "" : " h-screen overflow-auto"}`} style={{ "--report-accent": report.agency.accent } as CSSProperties}>
      {print && !embedded && <PrintOnLoad />}
      <div className="mx-auto max-w-[1180px]">
        <ReportHeader report={report} view={view} linkFor={linkFor} pdf={!embedded} />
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
    </Root>
  );
}
