import type { CSSProperties, ReactNode } from "react";
import { AiVisibilityCard } from "./AiVisibilityCard";
import { HeroRow } from "./HeroRow";
import { KpiTiles } from "./KpiTiles";
import { MapGridCard } from "./MapGridCard";
import { RankingsCard } from "./RankingsCard";
import { ReportHeader } from "./ReportHeader";
import { TopSearches } from "./TopSearches";
import { UpdateNotes } from "./UpdateNotes";
import type { ClientReport } from "@/lib/reports/client-report";

/** The whole report. The agency accent is the only colour set here (as --report-accent); the rest are tokens. */
export function ClientReportView({
  report,
  monthHref,
  footer,
}: {
  report: ClientReport;
  monthHref?: (month: string) => string;
  /** Extra controls under the report (signed-in clients only: sign out, other reports). Never on /r/. */
  footer?: ReactNode;
}) {
  return (
    <main className="client-report h-screen overflow-auto bg-background text-foreground" style={{ "--report-accent": report.agency.accent } as CSSProperties}>
      <div className="mx-auto max-w-[1180px]">
        <ReportHeader report={report} monthHref={monthHref} />
        <div className="grid gap-4 px-5 py-6 sm:px-7">
          {report.empty ? (
            <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted-foreground">No data for this month yet</p>
          ) : (
            <>
              <HeroRow report={report} />
              <KpiTiles report={report} />
              <TopSearches report={report} />
              <RankingsCard report={report} />
              <MapGridCard report={report} />
              <AiVisibilityCard report={report} />
            </>
          )}
          <UpdateNotes report={report} />
          <p className={footer ? "text-center text-sm text-muted-foreground" : "pb-4 text-center text-sm text-muted-foreground"}>Prepared by {report.agency.brandName}</p>
          {footer && <div className="flex flex-wrap items-center justify-center gap-4 pb-4">{footer}</div>}
        </div>
      </div>
    </main>
  );
}
