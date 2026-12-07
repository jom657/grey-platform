// The data behind the client report page (/r/[token], /my-report): a finished month
// (getClientReport) or this month so far (getLiveClientReport, live-report.ts). The agency id comes
// from the link row or the signed-in client; everything reads through tenantDb(agencyId).
import { lastMonths, pickMonth } from "@/lib/reports/months";
import { readWorkDone } from "@/lib/reports/work-done";
import { EMPTY_WORK_DONE, loadReportContext, monthlyReport, sanitizeForBrand, section, type ClientReport } from "@/lib/reports/report-core";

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
export { getLiveClientReport } from "@/lib/reports/live-report";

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
