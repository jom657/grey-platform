import { AiVisibilityCard } from "./AiVisibilityCard";
import { HeroRow } from "./HeroRow";
import { KpiTiles } from "./KpiTiles";
import { MapGridCard } from "./MapGridCard";
import { RankingsCard } from "./RankingsCard";
import { TopSearches } from "./TopSearches";
import type { ClientReport } from "@/lib/reports/client-report";

/** The numbers view. Today: the report sections that used to follow the live tiles. */
export function AnalyticsView({ report }: { report: ClientReport }) {
  if (!report.live && report.empty) return null; // Overview already says there's no data
  return (
    <>
      <HeroRow report={report} />
      {/* A live report has no monthly KPIs: the Overview shows its headline numbers. */}
      {!report.live && <KpiTiles report={report} />}
      <TopSearches report={report} />
      <RankingsCard report={report} />
      <MapGridCard report={report} />
      <AiVisibilityCard report={report} />
    </>
  );
}
