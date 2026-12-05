import type { CSSProperties, ReactNode } from "react";
import { AiVisibilityCard } from "./AiVisibilityCard";
import { ComingUp } from "./ComingUp";
import { HeroRow } from "./HeroRow";
import { KpiTiles } from "./KpiTiles";
import { LiveTiles } from "./LiveTiles";
import { MapGridCard } from "./MapGridCard";
import { RankingsCard } from "./RankingsCard";
import { ReportHeader } from "./ReportHeader";
import { TopSearches } from "./TopSearches";
import { UpdateNotes } from "./UpdateNotes";
import { WhatImproved } from "./WhatImproved";
import { WorkDone } from "./WorkDone";
import { fmtDay, monthName } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

const NO_DATA = <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted-foreground">No data for this month yet</p>;

function Sections({ report }: { report: ClientReport }) {
  return (
    <>
      <HeroRow report={report} />
      {/* A live report has no monthly KPIs: LiveTiles shows its numbers. */}
      {!report.live && <KpiTiles report={report} />}
      <TopSearches report={report} />
      <RankingsCard report={report} />
      <MapGridCard report={report} />
      <AiVisibilityCard report={report} />
    </>
  );
}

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
  const { live, liveFallback } = report;
  return (
    <main className="client-report h-screen overflow-auto bg-background text-foreground" style={{ "--report-accent": report.agency.accent } as CSSProperties}>
      <div className="mx-auto max-w-[1180px]">
        <ReportHeader report={report} monthHref={monthHref} />
        <div className="grid gap-4 px-5 py-6 sm:px-7">
          {live ? (
            // This month so far: tiles, what improved, what we did, coming up, then notes and sections.
            <>
              <LiveTiles live={live} empty={report.empty} />
              <WhatImproved improved={live.improved} />
              <WorkDone workDone={report.workDone} subtitle="So far this month" />
              <ComingUp plan={report.plan} />
              <UpdateNotes report={report} />
              <Sections report={report} />
            </>
          ) : (
            // A finished month, or last month while this month is too new (liveFallback).
            <>
              {liveFallback && (
                <p className="rounded-2xl border border-border bg-card px-5 py-4 text-[15px] text-foreground">
                  {liveFallback.startsOn
                    ? `This month starts showing on ${fmtDay(liveFallback.startsOn)}. Here is last month's report.`
                    : "This month's numbers will show once your data arrives. Here is last month's report."}
                </p>
              )}
              {report.empty ? (
                NO_DATA
              ) : (
                <Sections report={report} />
              )}
              <WorkDone workDone={report.workDone} subtitle={liveFallback ? "So far this month" : `In ${monthName(report.month)}`} />
              {liveFallback && <ComingUp plan={report.plan} />}
              <UpdateNotes report={report} />
            </>
          )}
          <p className={footer ? "text-center text-sm text-muted-foreground" : "pb-4 text-center text-sm text-muted-foreground"}>Prepared by {report.agency.brandName}</p>
          {footer && <div className="flex flex-wrap items-center justify-center gap-4 pb-4">{footer}</div>}
        </div>
      </div>
    </main>
  );
}
