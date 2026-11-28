import { tenantDb } from "@/lib/tenant/db";
import { reviewSummary, workDone, type ReviewSummary, type WorkDone } from "@/lib/project-analytics/activity";
import { isMagnetConfigured } from "@/lib/magnet/db";
import { getMagnetClient, resolveWindow } from "@/lib/magnet/queries";
import { computeClientTrends, type TrendMetric } from "@/lib/magnet/trend-queries";
import { gbpLocationIdsOf } from "@/lib/magnet/gbp-queries";
import { agencyBrandName, approvedHighlights, type ReportHighlight } from "@/lib/platform/report-data";
import { sanitizeHouseName } from "@/lib/platform/report-text";

// Portal reports for one of the agency's clients: work delivered (all
// clients), performance (only from connected sources in the read-only
// analytics DB) and approved monthly highlights. Ownership through tenantDb first.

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

const has = (v: unknown) => typeof v === "string" && v.trim().length > 0;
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
  let highlights: ReportHighlight[] = [];
  const magnetId = client.project?.magnetClientId ?? null;
  if (magnetId != null && isMagnetConfigured()) {
    const m = await getMagnetClient(magnetId);
    if (m) {
      const gbp = gbpLocationIdsOf(m).length > 0;
      const linked: Record<TrendMetric, boolean> = {
        leads: has(m.ghl_location_id) || has(m.lsa_customer_id),
        calls: has(m.ghl_location_id),
        profileActions: gbp,
        profileViews: gbp,
        gscClicks: has(m.website),
        gscImpressions: has(m.website),
        position: has(m.website),
        sessions: has(m.ga_id),
        spend: has(m.fb_account_id) || has(m.google_ads_id),
      };
      const shown = METRIC_ORDER.filter((x) => linked[x.key]);
      if (shown.length > 0) {
        const trends = await computeClientTrends(m, win);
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
      highlights = await approvedHighlights(magnetId, brandName);
    }
  }

  return {
    period: p,
    range: { start: win.currentStart, end: new Date(current.end.getTime() - 86_400_000).toISOString().slice(0, 10) },
    work: { ...work, gbpPosts },
    reviews,
    performance,
    highlights,
  };
}
