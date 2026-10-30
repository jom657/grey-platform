"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { isMagnetConfigured } from "@/lib/magnet/db";
import { getMagnetClient, resolveWindow } from "@/lib/magnet/queries";
import { computeClientHealth } from "@/lib/magnet/health-score";
import { computeClientHeadline } from "@/lib/magnet/analysis";
import { gbpLocationIdsOf } from "@/lib/magnet/gbp-queries";
import {
  computeClientTrends,
  type TrendMetric,
  type TrendSeries,
} from "@/lib/magnet/trend-queries";
import type { ClientTier, NarrativeBullet } from "@/lib/magnet/analysis-types";
import { computeSearchAndProfile } from "@/lib/magnet/detailed-queries";
import type { GbpSection, GscSection } from "@/lib/magnet/detailed-types";
import {
  channelCosts,
  recentLeads,
  type ChannelCost,
  type RecentLead,
} from "@/lib/magnet/lead-queries";
import {
  reviewSummary,
  workDone,
  type ReviewSummary,
  type WorkDone,
} from "@/lib/project-analytics/activity";

/**
 * Project → Analytics tab: a one-client "how did this week / month go" summary.
 * Visible to the team and to the project's CLIENT users; the full breakdown
 * stays on /analytics (linked from the tab).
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
      magnetClientId: number;
      businessName: string;
      /** Inclusive dates of the current and prior period. */
      current: { start: string; end: string };
      prior: { start: string; end: string };
      verdict: { score: number; tier: ClientTier; hint: string | null };
      bullets: NarrativeBullet[];
      /** Connected metrics only, in display order. */
      metrics: SummaryMetric[];
      /** Platforms with no account linked (team view only; empty for clients). */
      notConnected: string[];
      buckets: { start: string; end: string }[];
      gbpBuckets: { start: string; end: string }[] | null;
      gscDataThrough: string | null;
      gbpDataThrough: string | null;
    }
  | { state: "unlinked" }
  | { state: "not-configured" };

const DAY_MS = 86_400_000;
const lastDay = (excl: string) =>
  new Date(Date.parse(`${excl}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

const has = (v: string | null | undefined) => !!v && v.trim().length > 0;

/** Team on the project (or ADMIN/MANAGER) or one of its CLIENT users. */
async function requireProjectAnalyticsAccess(
  projectId: string
): Promise<{ isClient: boolean; magnetClientId: number | null; clientAccountId: string | null }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  const userId = session.user.id;

  const [project, user] = await Promise.all([
    prisma.project.findUnique({
      where: { id: projectId },
      select: {
        magnetClientId: true,
        clientAccountId: true,
        ownerId: true,
        members: { where: { id: userId }, select: { id: true } },
        clientUsers: { where: { id: userId }, select: { id: true } },
      },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
  ]);
  if (!project) throw new Error("Project not found");
  const role = user?.role ?? "";
  const isClient = role === "CLIENT";
  const allowed = isClient
    ? project.clientUsers.length > 0
    : role === "ADMIN" ||
      role === "MANAGER" ||
      project.ownerId === userId ||
      project.members.length > 0;
  if (!allowed) throw new Error("Forbidden");
  return {
    isClient,
    magnetClientId: project.magnetClientId,
    clientAccountId: project.clientAccountId,
  };
}

export async function getProjectAnalyticsSummary(
  projectId: string,
  period: SummaryPeriod = "week"
): Promise<ProjectAnalyticsSummary> {
  const { isClient, magnetClientId } = await requireProjectAnalyticsAccess(projectId);

  if (!isMagnetConfigured()) return { state: "not-configured" };
  if (magnetClientId == null) return { state: "unlinked" };
  const client = await getMagnetClient(magnetClientId);
  if (!client) return { state: "unlinked" };

  const p: SummaryPeriod = period === "month" ? "month" : "week";
  const win = resolveWindow(p === "week" ? "7d" : "30d");
  const label = p === "week" ? "Last 7 days" : "Last 30 days";

  const [trends, health] = await Promise.all([
    computeClientTrends(client, win),
    computeClientHealth([client], win, label, new Map()),
  ]);
  const row = health.rows[0];

  const links: Record<TrendMetric, boolean> = {
    leads: has(client.ghl_location_id) || has(client.lsa_customer_id),
    calls: has(client.ghl_location_id),
    profileActions: gbpLocationIdsOf(client).length > 0,
    profileViews: gbpLocationIdsOf(client).length > 0,
    gscClicks: has(client.website),
    gscImpressions: has(client.website),
    position: has(client.website),
    sessions: has(client.ga_id),
    spend: has(client.fb_account_id) || has(client.google_ads_id),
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
        !has(client.ghl_location_id) && "HighLevel (forms + calls)",
        !has(client.lsa_customer_id) && "Local Services Ads",
        gbpLocationIdsOf(client).length === 0 && "Google Business Profile",
        !has(client.website) && "Search Console",
        !has(client.ga_id) && "Google Analytics",
        !has(client.fb_account_id) && "Facebook Ads",
        !has(client.google_ads_id) && "Google Ads",
      ].filter((v): v is string => !!v);

  return {
    state: "ready",
    period: p,
    days: win.days,
    magnetClientId: client.id,
    businessName: client.business_name ?? client.client_name ?? `Client ${client.id}`,
    current: { start: win.currentStart, end: lastDay(win.currentEnd) },
    prior: { start: win.priorStart, end: lastDay(win.priorEnd) },
    verdict: {
      score: row?.score ?? 50,
      tier: row?.tier ?? "no-data",
      // Hints are internal ("consider upselling") — never shown to clients.
      hint: isClient ? null : row?.hint ?? null,
    },
    bullets: row ? computeClientHeadline([row], label) : [],
    metrics,
    notConnected,
    buckets: trends.buckets,
    gbpBuckets: trends.gbpBuckets,
    gscDataThrough: trends.gscDataThrough,
    gbpDataThrough: trends.gbpDataThrough,
  };
}

export type ProjectSearchAndProfile =
  | {
      state: "ready";
      businessName: string;
      /** Null when the client has no website (no Search Console). */
      gsc: GscSection | null;
      /** Null when the client has no GBP location ids. */
      gbp: GbpSection | null;
    }
  | { state: "unlinked" }
  | { state: "not-configured" };

/** The full Search Console + GBP views for the project's client, same
 *  week (7d) / month (30d) windows as the summary. */
export async function getProjectSearchAndProfile(
  projectId: string,
  period: SummaryPeriod = "week"
): Promise<ProjectSearchAndProfile> {
  const { magnetClientId } = await requireProjectAnalyticsAccess(projectId);
  if (!isMagnetConfigured()) return { state: "not-configured" };
  if (magnetClientId == null) return { state: "unlinked" };
  const client = await getMagnetClient(magnetClientId);
  if (!client) return { state: "unlinked" };

  const win = resolveWindow(period === "month" ? "30d" : "7d");
  const { gsc, gbp } = await computeSearchAndProfile(client, win);
  return {
    state: "ready",
    businessName: client.business_name ?? client.client_name ?? `Client ${client.id}`,
    gsc: has(client.website) ? gsc : null,
    gbp: gbpLocationIdsOf(client).length > 0 ? gbp : null,
  };
}

export type ProjectActivity = {
  work: WorkDone;
  /** Null when analytics isn't linked (no magnet client). */
  leads: RecentLead[] | null;
  costs: ChannelCost[];
  /** Null when MagnetOS holds no Google reviews for this client. */
  reviews: ReviewSummary | null;
};

const toDate = (d: string) => new Date(`${d}T00:00:00Z`);

/** Work done, latest leads + cost per lead, and reviews for the same
 *  week (7d) / month (30d) window as the summary. */
export async function getProjectActivity(
  projectId: string,
  period: SummaryPeriod = "week"
): Promise<ProjectActivity> {
  const { magnetClientId, clientAccountId } = await requireProjectAnalyticsAccess(projectId);
  const win = resolveWindow(period === "month" ? "30d" : "7d");
  const current = { start: toDate(win.currentStart), end: toDate(win.currentEnd) };
  const prior = { start: toDate(win.priorStart), end: toDate(win.priorEnd) };

  const client =
    magnetClientId != null && isMagnetConfigured() ? await getMagnetClient(magnetClientId) : null;

  const [work, leads, costs, reviews] = await Promise.all([
    workDone(projectId, clientAccountId, current.start, current.end),
    client ? recentLeads(client, win) : Promise.resolve(null),
    client ? channelCosts(client, win) : Promise.resolve([] as ChannelCost[]),
    clientAccountId ? reviewSummary(clientAccountId, current, prior) : Promise.resolve(null),
  ]);
  return { work, leads, costs, reviews };
}
