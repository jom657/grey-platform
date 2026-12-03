import { tenantDb } from "@/lib/tenant/db";
import { reviewSummary, workDone, type ReviewSummary, type WorkDone } from "@/lib/project-analytics/activity";
import { resolveWindow } from "@/lib/analytics/window";
import type { PlatformLinks } from "@/lib/analytics/types";
import { highLevelAvailable, platformLinks, readTrends, storeAccessFor, withStore, type TrendMetric } from "@/lib/analytics-store/read";
import { loadPortalStoreClients } from "@/lib/portal/analytics";
import { agencyBrandName, approvedHighlights, type ReportHighlight } from "@/lib/platform/report-data";
import { sanitizeHouseName } from "@/lib/platform/report-text";

// Portal reports for one of the agency's clients: work delivered (all
// clients), performance (only from connected sources, read from the
// analytics store on the agency's tenant login) and approved monthly highlights. Ownership through tenantDb first.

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
  performance: { state: "ready"; metrics: ReportMetric[]; dataThrough: string | null } | { state: "not_connected" };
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

/** A metric shows only when its source is connected; HighLevel calls not until HighLevel is fetched. */
function metricConnected(key: TrendMetric, l: PlatformLinks): boolean {
  switch (key) {
    case "leads":
      return l.lsa || (l.ghl && highLevelAvailable());
    case "calls":
      return l.ghl && highLevelAvailable();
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

  const [work, gbpPosts, reviews, brandName] = await Promise.all([
    client.project
      ? workDone(client.project.id, client.id, current.start, current.end)
      : Promise.resolve<WorkDone>({ tasks: [], taskCount: 0, blogPosts: [], photosPublished: 0, seoFixesDone: 0, reviewReplies: 0 }),
    db.gbpPost.count({ where: { clientAccountId: client.id, status: "PUBLISHED", publishedAt: { gte: current.start, lt: current.end } } }),
    reviewSummary(client.id, current, prior),
    agencyBrandName(agencyId),
  ]);
  // Internal task and post titles can name the house agency: scrub them.
  work.tasks = work.tasks.map((t) => ({ ...t, title: sanitizeHouseName(t.title, brandName) }));
  work.blogPosts = work.blogPosts.map((b) => ({ ...b, title: sanitizeHouseName(b.title, brandName) }));

  let performance: PortalReport["performance"] = { state: "not_connected" };
  const store = await loadPortalStoreClients(agencyId, { clientId: client.id });
  const sc = store?.[0];
  if (sc) {
    const links = platformLinks(sc);
    const shown = METRIC_ORDER.filter((x) => metricConnected(x.key, links));
    if (shown.length > 0) {
      const trends = await withStore(storeAccessFor([sc], { team: false }), (q) => readTrends(q, sc, win, 2));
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
  }
  // Approved highlights are platform rows (still keyed on the legacy analytics id).
  const magnetId = client.project?.magnetClientId ?? null;
  const highlights: ReportHighlight[] = magnetId != null ? await approvedHighlights(magnetId, brandName) : [];

  return {
    period: p,
    range: { start: win.currentStart, end: new Date(current.end.getTime() - 86_400_000).toISOString().slice(0, 10) },
    work: { ...work, gbpPosts },
    reviews,
    performance,
    highlights,
  };
}
