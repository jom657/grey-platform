import { tenantDb } from "@/lib/tenant/db";
import { reviewSummary, workDone, type ReviewSummary, type WorkDone } from "@/lib/project-analytics/activity";
import { resolveWindow } from "@/lib/analytics/window";
import { platformLinks, readTrends, storeAccessFor, withStore, type StoreClient, type TrendMetric } from "@/lib/analytics-store/read";
import { leadsCountable, loadPortalStoreClients, withoutHighLevel } from "@/lib/portal/analytics";
import { getAgencyAnalytics } from "@/lib/platform/agency-info";
import { agencyBrandName, approvedHighlights, type ReportHighlight } from "@/lib/platform/report-data";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { listHidden } from "@/lib/reports/work-items";
import { sanitizeHouseName } from "@/lib/platform/report-text";

// Portal reports for one of the agency's clients: work delivered (all
// clients), performance (only from connected sources, read from the
// analytics store on the agency's tenant login; "unavailable" when the store
// fails, so work and highlights still show) and approved monthly highlights
// (only with tool:analytics). Ownership through tenantDb first.

export type ReportPeriod = "week" | "month";

export interface ReportMetric {
  key: TrendMetric;
  label: string;
  current: number | null;
  prior: number | null;
  deltaPct: number | null;
  /** True when a lower number is better (search position). */
  lowerIsBetter: boolean;
}

export interface PortalReport {
  period: ReportPeriod;
  range: { start: string; end: string };
  work: WorkDone & { gbpPosts: number };
  reviews: ReviewSummary | null;
  performance: | { state: "ready"; metrics: ReportMetric[]; dataThrough: string | null }
    | { state: "not_connected" }
    | { state: "unavailable" };
  highlights: ReportHighlight[];
}

const METRIC_ORDER: { key: TrendMetric; label: string }[] = [
  { key: "leads", label: "Leads" },
  { key: "calls", label: "Calls" },
  { key: "profileActions", label: "Profile actions" },
  { key: "gscClicks", label: "Search clicks" },
  { key: "position", label: "Average search position" },
  { key: "gscImpressions", label: "Search impressions" },
  { key: "profileViews", label: "Profile views" },
  { key: "sessions", label: "Website sessions" },
  { key: "spend", label: "Ad spend" },
];

/**
 * A metric shows only when its source is connected. No HighLevel / CallRail
 * in the portal for now: calls never show, leads only from LSA.
 */
function metricConnected(key: TrendMetric, c: StoreClient): boolean {
  const l = platformLinks(c);
  switch (key) {
    case "leads":
      return leadsCountable(c);
    case "calls":
      return false;
    case "profileActions":
    case "profileViews":
      return l.gbp;
    case "gscClicks":
    case "gscImpressions":
    case "position":
      return l.gsc;
    case "sessions":
      return l.ga;
    case "spend":
      return l.googleAds || l.fb;
  }
}
const day = (d: string) => new Date(`${d}T00:00:00Z`);

export async function getPortalReport(agencyId: string, clientId: string, period: ReportPeriod): Promise<PortalReport | null> {
  const db = tenantDb(agencyId);
  const client = await db.clientAccount.findFirst({
    where: { id: clientId },
    select: { id: true, project: { select: { id: true, magnetClientId: true } } },
  });
  if (!client) return null;

  const p: ReportPeriod = period === "week" ? "week" : "month";
  const win = resolveWindow(p === "week" ? "7d" : "30d");
  const current = { start: day(win.currentStart), end: day(win.currentEnd) };
  const prior = { start: day(win.priorStart), end: day(win.priorEnd) };

  const [hidden, tasksOn] = await Promise.all([listHidden(agencyId, client.id), agencyHasTasks(agencyId)]);
  const [work, gbpPosts, reviews, brandName] = await Promise.all([
    client.project
      ? workDone(client.project.id, client.id, current.start, current.end, { agencyBoardOnly: true, hidden, skipTasks: !tasksOn })
      : Promise.resolve<WorkDone>({ tasks: [], taskCount: 0, blogPosts: [], photosPublished: 0, seoFixesDone: 0, reviewReplies: 0 }),
    db.gbpPost.count({ where: { clientAccountId: client.id, status: "PUBLISHED", publishedAt: { gte: current.start, lt: current.end } } }),
    reviewSummary(client.id, current, prior),
    agencyBrandName(agencyId),
  ]);
  // Internal task and post titles can name the house agency: scrub them.
  work.tasks = work.tasks.map((t) => ({ ...t, title: sanitizeHouseName(t.title, brandName) }));
  work.blogPosts = work.blogPosts.map((b) => ({ ...b, title: sanitizeHouseName(b.title, brandName) }));

  let performance: PortalReport["performance"] = { state: "not_connected" };
  try {
    const store = await loadPortalStoreClients(agencyId, { clientId: client.id });
    const sc = store?.[0];
    const shown = sc ? METRIC_ORDER.filter((x) => metricConnected(x.key, sc)) : [];
    if (sc && shown.length > 0) {
      const trends = await withStore(storeAccessFor([sc], { team: false }), (q) => readTrends(q, withoutHighLevel(sc), win, 2));
      performance = {
        state: "ready",
        dataThrough: trends.gscDataThrough ?? trends.gbpDataThrough ?? null,
        metrics: shown.map(({ key, label }) => {
          const s = trends.series[key] ?? [];
          const cur = s[s.length - 1] ?? null;
          const pri = s[s.length - 2] ?? null;
          const deltaPct = key === "position" || cur == null || pri == null || pri <= 0 ? null : Math.round(((cur - pri) / pri) * 100);
          return { key, label, current: cur, prior: pri, deltaPct, lowerIsBetter: key === "position" };
        }),
      };
    }
  } catch (err) {
    console.error("[portal-reports] performance failed:", err);
    performance = { state: "unavailable" };
  }
  // Approved highlights are platform rows (still keyed on the legacy analytics
  // id); they're analytics-derived, so they follow tool:analytics.
  const magnetId = client.project?.magnetClientId ?? null;
  const analyticsOn = magnetId != null && (await getAgencyAnalytics(agencyId))?.enabled === true;
  const highlights: ReportHighlight[] = analyticsOn ? await approvedHighlights(magnetId, brandName) : [];

  return {
    period: p,
    range: { start: win.currentStart, end: new Date(current.end.getTime() - 86_400_000).toISOString().slice(0, 10) },
    work: { ...work, gbpPosts },
    reviews,
    performance,
    highlights,
  };
}
