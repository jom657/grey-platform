import { LiveTiles } from "./LiveTiles";
import { WhatImproved } from "./WhatImproved";
import { fmtDay } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

const NO_DATA = <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted-foreground">No data for this month yet</p>;

/** The at-a-glance view. Filled out in the dashboard tasks; today it holds the live tiles or the fallback note. */
export function OverviewView({ report }: { report: ClientReport }) {
  const { live, liveFallback } = report;
  if (live) {
    return (
      <>
        <LiveTiles live={live} empty={report.empty} />
        <WhatImproved improved={live.improved} />
      </>
    );
  }
  return (
    <>
      {liveFallback && (
        <p className="rounded-2xl border border-border bg-card px-5 py-4 text-[15px] text-foreground">
          {liveFallback.startsOn
            ? `This month starts showing on ${fmtDay(liveFallback.startsOn)}. Here is last month's report.`
            : "This month's numbers will show once your data arrives. Here is last month's report."}
        </p>
      )}
      {report.empty && NO_DATA}
    </>
  );
}
