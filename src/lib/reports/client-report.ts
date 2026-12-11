// The data behind the client report page (/r/[token], /my-report, the previews): the agency's
// published monthly report (loadClientLinkReport), a finished month built from stored data
// (getClientReport) or this month so far (getLiveClientReport, live-report.ts). The agency id comes
// from the link row or the signed-in client; everything reads through tenantDb(agencyId).
import { lastMonths, pickMonth } from "@/lib/reports/months";
import { readWorkDone } from "@/lib/reports/work-done";
import { getLiveClientReport } from "@/lib/reports/live-report";
import { getPublishedContent, latestPublished, listMonthlyReports } from "@/lib/reports/monthly/store";
import { publishedToReport } from "@/lib/reports/monthly/to-report";
import { endOfMonthUtc, readReportMapGrids } from "@/lib/map-grids/report";
import { readReportAiVisibility } from "@/lib/ai-visibility/report";
import { EMPTY_WORK_DONE, baseReport, loadReportContext, monthlyReport, sanitizeForBrand, section, type ClientReport } from "@/lib/reports/report-core";

export { lastMonths, pickMonth };
export {
  DEFAULT_ACCENT,
  type ChannelName,
  type ClientReport,
  type Fig,
  type Headline,
  type HeadlineKey,
  type LiveSection,
  type LiveTile,
  type ReportAnalytics,
  type ReportGoals,
} from "@/lib/reports/report-core";
export type { RoadmapProgress } from "@/lib/reports/goals";
export { getLiveClientReport };

export async function getClientReport(
  agencyId: string,
  clientAccountId: string,
  month: string,
  now: Date = new Date(),
): Promise<ClientReport> {
  const selected = pickMonth(month, lastMonths(now));
  const ctx = await loadReportContext(agencyId, clientAccountId);
  const [report, workDone] = await Promise.all([
    monthlyReport(ctx, selected, now),
    section("work done", () => readWorkDone(agencyId, clientAccountId, selected, { now })),
  ]);
  const clean = await sanitizeForBrand(agencyId, workDone ?? EMPTY_WORK_DONE, []);
  return { ...report, workDone: clean.workDone, comingUpTasks: [] };
}

/**
 * What the client's link shows for `?month=` (spec §3, "published, then built"):
 * - no month, or junk: the latest published report, else this month so far;
 * - "now": this month so far;
 * - a month of lastMonths(): its published report, else the report built from stored data.
 * Every report carries `publishedMonths` for the picker. A failed monthly-report read counts as
 * "nothing published" (the built or live report shows), never a thrown page.
 */
export async function loadClientLinkReport(
  agencyId: string,
  clientAccountId: string,
  monthParam: string | undefined,
  now: Date = new Date(),
): Promise<ClientReport> {
  const months = lastMonths(now);
  const asked = monthParam === "now" ? "now" : monthParam !== undefined && months.includes(monthParam) ? monthParam : null;
  const listed = section("published months", async () =>
    (await listMonthlyReports(agencyId, clientAccountId, months)).filter((r) => r.status === "PUBLISHED").map((r) => r.month),
  );

  const build = async (): Promise<ClientReport> => {
    if (asked === "now") return getLiveClientReport(agencyId, clientAccountId, now);
    const month = asked ?? (await section("latest published", () => latestPublished(agencyId, clientAccountId)))?.month ?? null;
    if (month) {
      const row = await section("published report", () => getPublishedContent(agencyId, clientAccountId, month));
      if (row) return publishedToReport(baseReport(await loadReportContext(agencyId, clientAccountId), month, now), row);
    }
    return asked ? getClientReport(agencyId, clientAccountId, asked, now) : getLiveClientReport(agencyId, clientAccountId, now);
  };

  const report = await build();
  // Map grids: a published or finished month shows that month's scan (the newest up to its end);
  // this month so far (and its fallback) shows the latest scan. Stored scans only, never a live fetch.
  const until = report.live || report.liveFallback ? undefined : endOfMonthUtc(report.month);
  const [publishedMonths, mapGrids, aiVisibility] = await Promise.all([
    listed,
    section("map grids", () => readReportMapGrids(agencyId, clientAccountId, until)),
    // A published report carries its frozen copy; only built and live months read the newest check.
    report.published ? Promise.resolve(report.aiVisibility ?? null) : section("ai visibility", () => readReportAiVisibility(agencyId, clientAccountId, until, now)),
  ]);
  return { ...report, publishedMonths: publishedMonths ?? [], mapGrids: mapGrids ?? [], aiVisibility: aiVisibility ?? null };
}
