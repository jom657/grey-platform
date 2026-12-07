"use server";

import { requireProjectAnalyticsAccess } from "@/lib/project-analytics/access";
import {
  highLevelAvailable,
  loadStoreClients,
  platformLinks,
  readChannelCosts,
  readCoverage,
  readHealthInputs,
  readRecentLeads,
  readSearchAndProfile,
  readTrends,
  storeAccessFor,
  withStore,
  type ChannelCost,
  type RecentLead,
  type StoreClient,
  type TrendMetric,
  type TrendSeries,
} from "@/lib/analytics-store/read";
import { resolveWindow } from "@/lib/analytics/window";
import { buildClientHealth, coveredPresence } from "@/lib/analytics/health-score";
import { computeClientHeadline } from "@/lib/analytics/analysis";
import type { ClientTier, NarrativeBullet } from "@/lib/analytics/analysis-types";
import type { GbpSection, GscSection } from "@/lib/analytics/detailed-types";
import { reviewSummary, workDone, type ReviewSummary, type WorkDone } from "@/lib/project-analytics/activity";

/**
 * Project → Analytics tab: a one-client "how did this week / month go" summary,
 * read from the analytics store for the project's ClientAccount. Visible to the
 * team and to the project's CLIENT users (who read on their agency's tenant
 * login); the full breakdown stays on /analytics (linked from the tab).
 */

export type SummaryPeriod = "week" | "month";

export type SummaryMetric = {
  key: TrendMetric;
  /** Newest bucket (= the /analytics current period). Null = no data. */
  current: number | null;
  /** Bucket before it (= the /analytics prior period). */
  prior: number | null;
  /** % change; null when prior is 0 / missing. Not used for `position`. */
  deltaPct: number | null;
  series: TrendSeries;
};

export type ProjectAnalyticsSummary =
  | {
      state: "ready";
      period: SummaryPeriod;
      days: number;
      /** ClientAccount id (opens /analytics?clientId=…). */
      clientId: string;
      businessName: string;
      /** Inclusive dates of the current and prior period. */
      current: { start: string; end: string };
      prior: { start: string; end: string };
      verdict: { score: number; tier: ClientTier; hint: string | null };
      bullets: NarrativeBullet[];
      /** Connected metrics only, in display order. */
      metrics: SummaryMetric[];
      /** Platforms not connected (team view only; empty for clients). */
      notConnected: string[];
      buckets: { start: string; end: string }[];
      gbpBuckets: { start: string; end: string }[] | null;
      gscDataThrough: string | null;
      gbpDataThrough: string | null;
      /** GBP locations that stopped updating (shown as stale, not as current numbers). */
      gbpStale: { locationId: string; lastDate: string }[];
    }
  | { state: "unlinked" }
  | { state: "not-configured" };

const DAY_MS = 86_400_000;
const lastDay = (excl: string) => new Date(Date.parse(`${excl}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

const storeConfigured = () => !!process.env.ANALYTICS_READER_URL && !!process.env.ANALYTICS_TENANT_URL;

/** The project's analytics client (tool:analytics enforced) and how to read it. */
async function projectClient(projectId: string) {
  const access = await requireProjectAnalyticsAccess(projectId);
  if (!access.clientAccountId) return { access, client: null };
  const [client] = await loadStoreClients({ id: access.clientAccountId });
  return { access, client: client ?? null };
}

const storeFor = (client: StoreClient, isClient: boolean) => storeAccessFor([client], { team: !isClient });

export async function getProjectAnalyticsSummary(
  projectId: string,
  period: SummaryPeriod = "week"
): Promise<ProjectAnalyticsSummary> {
  const { access, client } = await projectClient(projectId);
  if (!storeConfigured()) return { state: "not-configured" };
  if (!client) return { state: "unlinked" };
  const { isClient } = access;

  const p: SummaryPeriod = period === "month" ? "month" : "week";
  const win = resolveWindow(p === "week" ? "7d" : "30d");
  const label = p === "week" ? "Last 7 days" : "Last 30 days";

  const [trends, inputs, cov] = await withStore(storeFor(client, isClient), (q) =>
    Promise.all([readTrends(q, client, win), readHealthInputs(q, [client], win), readCoverage(q, [client], win)])
  );
  const row = buildClientHealth(
    inputs.map((i) => ({
      ...i,
      // A source whose prior window isn't stored yet would score as huge growth: treat it as absent.
      present: coveredPresence(i.present, cov.get(i.clientId) ?? {}),
      projectId,
      projectName: null,
    })),
    label
  ).rows[0];

  const l = platformLinks(client);
  const links: Record<TrendMetric, boolean> = {
    leads: l.ghl || l.lsa,
    // HighLevel calls: hidden until HighLevel is fetched (not available, never 0).
    calls: l.ghl && highLevelAvailable(),
    profileActions: l.gbp,
    profileViews: l.gbp,
    gscClicks: l.gsc,
    gscImpressions: l.gsc,
    position: l.gsc,
    sessions: l.ga,
    spend: l.fb || l.googleAds,
  };
  const order: TrendMetric[] = [
    "leads",
    "calls",
    "profileActions",
    "gscClicks",
    "position",
    "gscImpressions",
    "profileViews",
    "sessions",
    "spend",
  ];
  const metrics: SummaryMetric[] = order
    .filter((k) => links[k])
    .map((key) => {
      const series = trends.series[key];
      const current = series[series.length - 1] ?? null;
      const prior = series[series.length - 2] ?? null;
      const deltaPct =
        key === "position" || current == null || prior == null || prior <= 0
          ? null
          : Math.round(((current - prior) / prior) * 100);
      return { key, current, prior, deltaPct, series };
    });

  const notConnected = isClient
    ? []
    : [
        !l.ghl && "HighLevel or CallRail (forms + calls)",
        !l.lsa && "Local Services Ads",
        !l.gbp && "Google Business Profile",
        !l.gsc && "Search Console",
        !l.ga && "Google Analytics",
        !l.fb && "Facebook Ads",
        !l.googleAds && "Google Ads",
      ].filter((v): v is string => !!v);

  return {
    state: "ready",
    period: p,
    days: win.days,
    clientId: client.id,
    businessName: client.businessName,
    current: { start: win.currentStart, end: lastDay(win.currentEnd) },
    prior: { start: win.priorStart, end: lastDay(win.priorEnd) },
    verdict: {
      score: row?.score ?? 50,
      tier: row?.tier ?? "no-data",
      // Hints are internal ("consider upselling"), never shown to clients.
      hint: isClient ? null : row?.hint ?? null,
    },
    bullets: row ? computeClientHeadline([row], label) : [],
    metrics,
    notConnected,
    buckets: trends.buckets,
    gbpBuckets: trends.gbpBuckets,
    gscDataThrough: trends.gscDataThrough,
    gbpDataThrough: trends.gbpDataThrough,
    gbpStale: trends.gbpStale,
  };
}

export type ProjectSearchAndProfile =
  | {
      state: "ready";
      businessName: string;
      /** Null when Search Console isn't connected. */
      gsc: GscSection | null;
      /** Null when no GBP location is connected. */
      gbp: GbpSection | null;
    }
  | { state: "unlinked" }
  | { state: "not-configured" };

/** The Search Console + GBP views for the project's client, same windows as the summary. */
export async function getProjectSearchAndProfile(
  projectId: string,
  period: SummaryPeriod = "week"
): Promise<ProjectSearchAndProfile> {
  const { access, client } = await projectClient(projectId);
  if (!storeConfigured()) return { state: "not-configured" };
  if (!client) return { state: "unlinked" };
  const win = resolveWindow(period === "month" ? "30d" : "7d");
  const { gsc, gbp } = await withStore(storeFor(client, access.isClient), (q) => readSearchAndProfile(q, client, win));
  return { state: "ready", businessName: client.businessName, gsc, gbp };
}

export type ProjectActivity = {
  work: WorkDone;
  /** Null when the project has no analytics client. */
  leads: RecentLead[] | null;
  costs: ChannelCost[];
  /** Null when no Google reviews are stored for this client. */
  reviews: ReviewSummary | null;
};

const toDate = (d: string) => new Date(`${d}T00:00:00Z`);

/** Work done, latest leads + cost per lead, and reviews for the summary's window. */
export async function getProjectActivity(projectId: string, period: SummaryPeriod = "week"): Promise<ProjectActivity> {
  const { access, client } = await projectClient(projectId);
  const { clientAccountId } = access;
  const win = resolveWindow(period === "month" ? "30d" : "7d");
  const current = { start: toDate(win.currentStart), end: toDate(win.currentEnd) };
  const prior = { start: toDate(win.priorStart), end: toDate(win.priorEnd) };
  const readable = client && storeConfigured() ? client : null;

  const [work, store, reviews] = await Promise.all([
    workDone(projectId, clientAccountId, current.start, current.end),
    readable
      ? withStore(storeFor(readable, access.isClient), (q) =>
          Promise.all([readRecentLeads(q, readable, win), readChannelCosts(q, readable, win)])
        )
      : Promise.resolve(null),
    clientAccountId ? reviewSummary(clientAccountId, current, prior) : Promise.resolve(null),
  ]);
  return { work, leads: store ? store[0] : null, costs: store ? store[1] : [], reviews };
}
