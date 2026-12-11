// Shared core of the client report (/r/[token], /my-report): the report type, the per-part failure
// pattern, the client/agency/store context and the finished-month report. Used by getClientReport
// (client-report.ts) and getLiveClientReport (live-report.ts). Reads one client through the analytics
// store readers and tenantDb(agencyId). A source that isn't connected, or has nothing for the
// month, is null with a reason, never 0.
import type { ReportAiVisibility } from "@/lib/ai-visibility/report-shape";
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { parseAccentColor } from "@/lib/agencies/accent";
import { listReportNotes } from "@/lib/reports/notes";
import { loadPortalStoreClients, withoutHighLevel } from "@/lib/portal/analytics";
import { platformLinks, readDashboardSources, readKpis, readSearchHistory, storeAccessFor, withStore, type StoreClient } from "@/lib/analytics-store/read";
import { MAX_LOOKBACK_MONTHS, firstFullMonth, historyWindow, lastMonths, monthWindow, shiftMonth } from "@/lib/reports/months";
import { toChannels, toHistory, toProfile, toSearch } from "@/lib/reports/dashboard-data";
import { getAgencyBrand } from "@/lib/platform/agency-brand";
import { sanitizeHouseName } from "@/lib/platform/report-text";
import type { WorkDoneItem } from "@/lib/reports/work-done";
import type { MapGridView } from "@/lib/map-grids/types";
import { readReportQuestions, type ReportQuestions } from "@/lib/reports/questions";
import { getGoals, roadmapProgress, type RoadmapProgress } from "@/lib/reports/goals";
import { buildAnalyticsVerdict, buildHeadline, buildVerdict } from "@/lib/reports/verdict";

export const DEFAULT_ACCENT = "#334155";

export type Fig = { value: number; prev: number | null };
export type ChannelName = "Google search" | "Typed it in" | "Google Maps" | "Ads" | "Social media" | "Email" | "Other websites";
/** Client-sized figures for the Analytics view; every part is null when its source is missing or empty. */
export type ReportAnalytics = {
  search: { clicks: Fig; impressions: Fig; position: Fig; daily: { day: string; n: number; prev: number | null }[] } | null;
  channels: { name: ChannelName; sessions: number; share: number }[] | null;
  profile: { directions: number; calls: number; website: number; views: { search: number; maps: number; phone: number; computer: number } } | null;
  history: { metric: "clicks" | "actions"; months: { month: string; n: number | null }[] } | null;
};

export type HeadlineKey = "calls" | "leads" | "gscClicks" | "sessions" | "gbpActions";
export type Headline = { key: HeadlineKey; label: string; value: number; prev: number | null };
export type ReportGoals = {
  goal: string | null;
  strategy: string | null;
  roadmap: { d90: string | null; m3to6: string | null; m7to9: string | null; m12: string | null };
  progress: RoadmapProgress;
  /** YYYY-MM-DD the plan started (the agency's date, else the day the client was added). */
  startedOn: string;
};

export const EMPTY_ANALYTICS: ReportAnalytics = { search: null, channels: null, profile: null, history: null };

export type ClientReport = {
  client: { name: string };
  agency: { brandName: string; logoUrl: string | null; accent: string };
  month: string;
  months: string[];
  hero: {
    beforeAfter: { from: number; to: number; fromMonth: string } | null;
    calls: { value: number; prev: number | null } | null;
    third: { label: string; value: number; prev: number | null } | null;
  };
  kpis: { key: "gscClicks" | "sessions" | "gbpActions"; label: string; value: number | null; prev: number | null; reason?: string }[];
  topSearches: { query: string; clicks: number; position: number; positionChange: number | null }[];
  notes: { body: string; createdAt: string }[];
  empty: boolean;
  analytics: ReportAnalytics;
  /** At most 4 headline numbers, never a null value. */
  headline: Headline[];
  /** One plain-English sentence for the top of the Overview. */
  verdict: string;
  /** One plain-English sentence for the top of the Analytics view. */
  analyticsVerdict: string;
  /** The agency's goal, strategy and roadmap; null when all of it is empty. */
  goals: ReportGoals | null;
  /** What we did in `month` (on a live fallback: this month). Empty when the feed fails. */
  workDone: { items: WorkDoneItem[]; more: number };
  /** This month so far; set only by getLiveClientReport. */
  live: LiveSection | null;
  /** Coming up; live only. */
  plan: { body: string; updatedAt: string } | null;
  /** Open agency-board tasks due in the next 30 days; live only (others []). */
  comingUpTasks: { id: string; title: string; dueDate: string }[];
  /** This month was asked for but too few days are loaded: this is last month's report. */
  /** startsOn: the day it starts showing; null when no source has loaded yet (no date to promise). */
  liveFallback: { startsOn: string | null } | null;
  /** The agency's published monthly report for `month` (publishedToReport); null for a built or live report. */
  published: { summary: string; improved: string[]; comingUp: string; note: string; publishedAt: string; periodLabel: string } | null;
  /** Months (of `months`) that have a published report: marked in the month picker. */
  publishedMonths: string[];
  /** Platform map grids, client view (no competitors, errors or cost); set by loadClientLinkReport. */
  mapGrids?: MapGridView[];
  /** The Overview's customers / worth it / found on Google answers; null or absent when nothing has data. */
  questions?: ReportQuestions | null;
  /** AI visibility for Found on Google: frozen in a published report, else the newest check (loadClientLinkReport). */
  aiVisibility?: ReportAiVisibility | null;
};

export type LiveTile = {
  key: "calls" | "leads" | "gscClicks" | "sessions" | "gbpActions" | "cpl";
  label: string;
  value: number | null;
  prev: number | null;
  lowerIsBetter?: boolean;
  reason?: string;
  /** The source isn't updated through the window: the number is partial, so it is not a headline. */
  stale?: boolean;
  /** Nothing is loaded for this tile yet: the 0 is "no data", not a real zero. */
  noData?: boolean;
};
/** `failed`: the tiles read threw (tiles is then []), which is not the same as nothing connected. */
export type LiveSection = { through: string; currentLabel: string; priorLabel: string; tiles: LiveTile[]; improved: string[]; failed: boolean };

// ── Report ───────────────────────────────────────────────────────────────────

const NO_DATA = "No data for this month yet";

const LOAD_FAILED = "Couldn't load this month";

function cell(connected: boolean, notConnected: string, cur: number, prior: number, hasData = true, failed = false) {
  if (connected && failed) return { value: null, prev: null, reason: LOAD_FAILED };
  if (!connected) return { value: null, prev: null, reason: notConnected };
  if (!hasData) return { value: null, prev: null, reason: "No recent data yet" };
  if (cur === 0 && prior === 0) return { value: null, prev: null, reason: NO_DATA };
  return { value: cur, prev: prior > 0 ? prior : null };
}

export const EMPTY_WORK_DONE: ClientReport["workDone"] = { items: [], more: 0 };

/** Task titles are typed by agency staff and can name the house agency: show the agency's own brand (as getPortalReport does). */
export async function sanitizeForBrand(agencyId: string, workDone: ClientReport["workDone"], comingUp: ClientReport["comingUpTasks"]) {
  if (!comingUp.length && !workDone.items.some((i) => i.kind === "TASK")) return { workDone, comingUpTasks: comingUp };
  const brand = await section("brand name", async () => (await getAgencyBrand(agencyId)).name);
  // No brand to swap in: leave the task titles out rather than show an unscrubbed one.
  if (brand === null) return { workDone: { ...workDone, items: workDone.items.filter((i) => i.kind !== "TASK") }, comingUpTasks: [] };
  return {
    workDone: { ...workDone, items: workDone.items.map((i) => (i.kind === "TASK" ? { ...i, text: sanitizeHouseName(i.text, brand) } : i)) },
    comingUpTasks: comingUp.map((t) => ({ ...t, title: sanitizeHouseName(t.title, brand) })),
  };
}

/** One part of the report: a failure is logged and the part is null, never a thrown page. */
export async function section<T>(name: string, fn: () => Promise<T | null>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[client-report] ${name} failed:`, err instanceof Error ? err.message : "error");
    return null;
  }
}

/** The month's agency notes; [] when the read fails. */
export async function readNotes(agencyId: string, clientAccountId: string, month: string): Promise<ClientReport["notes"]> {
  const rows = await section("notes", () => listReportNotes(agencyId, clientAccountId, month));
  return (rows ?? []).map((n) => ({ body: n.body, createdAt: n.createdAt.toISOString() }));
}

export type ReportContext = {
  agencyId: string;
  clientAccountId: string;
  client: ClientReport["client"];
  /** The day the client was created (YYYY-MM-DD, UTC); the roadmap starts here unless the agency set a day. */
  createdOn: string;
  agency: ClientReport["agency"];
  /** Null when analytics is off for the agency or the store isn't configured. */
  store: StoreClient | null;
};

/** The client (through tenantDb, so another agency's client is "not found"), its agency's brand and its store row. */
export async function loadReportContext(agencyId: string, clientAccountId: string): Promise<ReportContext> {
  const client = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { businessName: true, createdAt: true } });
  if (!client) throw new Error("Report not found");
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { brandName: true, logoUrl: true, accentColor: true } });
  if (!agency) throw new Error("Report not found");
  let accent = DEFAULT_ACCENT;
  try {
    accent = parseAccentColor(agency.accentColor) ?? DEFAULT_ACCENT;
  } catch {
    // A malformed stored colour falls back to the neutral one.
  }
  const store = (await loadPortalStoreClients(agencyId, { clientId: clientAccountId }))?.find((c) => c.id === clientAccountId) ?? null;
  return {
    agencyId,
    clientAccountId,
    client: { name: client.businessName },
    createdOn: client.createdAt.toISOString().slice(0, 10),
    agency: { brandName: agency.brandName, logoUrl: agency.logoUrl, accent },
    store,
  };
}

/** The goals card: null when the row is missing or every text field is empty. */
export async function readGoals(ctx: ReportContext, now: Date): Promise<ReportGoals | null> {
  const g = await section("goals", () => getGoals(ctx.agencyId, ctx.clientAccountId));
  if (!g || !(g.goal || g.strategy || g.roadmap90 || g.roadmap3to6 || g.roadmap7to9 || g.roadmap12)) return null;
  return {
    goal: g.goal,
    strategy: g.strategy,
    roadmap: { d90: g.roadmap90, m3to6: g.roadmap3to6, m7to9: g.roadmap7to9, m12: g.roadmap12 },
    progress: roadmapProgress(g.startedOn ?? ctx.createdOn, now.toISOString().slice(0, 10)),
    startedOn: g.startedOn ?? ctx.createdOn,
  };
}

/** The finished-month report (every part but What we did). */
export async function monthlyReport(ctx: ReportContext, selected: string, now: Date): Promise<ClientReport> {
  const { agencyId, clientAccountId, store } = ctx;
  const [notes, goals] = await Promise.all([readNotes(agencyId, clientAccountId, selected), readGoals(ctx, now)]);
  const links = store ? platformLinks(store) : { gsc: false, ga: false, gbp: false };
  let read: Awaited<ReturnType<typeof readMonth>> | null = null;
  if (store) {
    try {
      read = await readMonth(store, selected);
    } catch (err) {
      console.error("[client-report] store read failed:", err instanceof Error ? err.message : "error");
    }
  }

  const failed = !!store && !read;
  // Reuses the month's totals already read above.
  const questions = await section("questions", () =>
    readReportQuestions(ctx, monthWindow(selected), {
      pre: read
        ? {
            totals: {
              gscClicks: links.gsc ? { current: read.kpis.gscClicks.current, prior: read.kpis.gscClicks.prior } : null,
              sessions: links.ga ? { current: read.kpis.sessions.current, prior: read.kpis.sessions.prior } : null,
              gbpCalls: read.gbp?.hasData ? { current: read.gbp.summary.current.calls, prior: read.gbp.summary.prior.calls } : null,
            },
          }
        : {},
    }),
  );
  const gscCell = cell(links.gsc, "Search Console isn't connected", read?.kpis.gscClicks.current ?? 0, read?.kpis.gscClicks.prior ?? 0, true, failed);
  const gaCell = cell(links.ga, "Google Analytics isn't connected", read?.kpis.sessions.current ?? 0, read?.kpis.sessions.prior ?? 0, true, failed);
  const gbpCell = cell(
    links.gbp,
    "Business Profile isn't connected",
    read?.kpis.gbpActions.current ?? 0,
    read?.kpis.gbpActions.prior ?? 0,
    read?.kpis.gbpActions.hasData ?? false,
    failed,
  );
  const kpis: ClientReport["kpis"] = [
    { key: "gscClicks", label: "Search clicks", ...gscCell },
    { key: "sessions", label: "Website sessions", ...gaCell },
    { key: "gbpActions", label: "Profile actions", ...gbpCell },
  ];

  const calls = read?.gbp?.summary.current.calls ?? 0;
  const callsPrev = read?.gbp?.summary.prior.calls ?? 0;
  const topSearches = (gscCell.value !== null ? read?.gsc?.topQueries ?? [] : []).slice(0, 10).map((r) => ({
    query: r.query,
    clicks: r.clicks,
    position: r.position,
    positionChange: r.positionPrior === null ? null : Math.round((r.positionPrior - r.position) * 10) / 10,
  }));

  const hero: ClientReport["hero"] = {
    beforeAfter:
      read?.firstFull && gscCell.value !== null && read.firstFull.month !== selected
        ? { from: read.firstFull.clicks, to: gscCell.value, fromMonth: read.firstFull.month }
        : null,
    calls: gbpCell.value !== null && (calls > 0 || callsPrev > 0) ? { value: calls, prev: callsPrev > 0 ? callsPrev : null } : null,
    third: gaCell.value !== null ? { label: "Website sessions", value: gaCell.value, prev: gaCell.prev } : null,
  };
  const headline = buildHeadline({ live: null, kpis, hero });

  return {
    client: ctx.client,
    agency: ctx.agency,
    month: selected,
    months: lastMonths(now),
    hero,
    kpis,
    topSearches,
    notes,
    empty: kpis.every((k) => k.value === null),
    analytics: {
      search: toSearch(read?.gsc ?? null, gscCell.prev !== null),
      channels: toChannels(read?.ga ?? null),
      profile: toProfile(read?.gbp ?? null),
      history: read ? toHistory(read.gscDaily, read.gbpDaily, selected) : null,
    },
    headline,
    verdict: buildVerdict({ live: false, month: selected, headline }),
    analyticsVerdict: buildAnalyticsVerdict({ headline }),
    goals,
    workDone: EMPTY_WORK_DONE,
    live: null,
    plan: null,
    comingUpTasks: [],
    liveFallback: null,
    published: null,
    publishedMonths: [],
    questions,
  };
}

/** An empty report for `month` with only the client, agency and picker months: the base a published report is laid on. */
export function baseReport(ctx: ReportContext, month: string, now: Date): ClientReport {
  return {
    client: ctx.client,
    agency: ctx.agency,
    month,
    months: lastMonths(now),
    hero: { beforeAfter: null, calls: null, third: null },
    kpis: [],
    topSearches: [],
    notes: [],
    empty: false,
    analytics: EMPTY_ANALYTICS,
    headline: [],
    verdict: "",
    analyticsVerdict: "",
    goals: null,
    workDone: EMPTY_WORK_DONE,
    live: null,
    plan: null,
    comingUpTasks: [],
    liveFallback: null,
    published: null,
    publishedMonths: [],
  };
}

async function readMonth(store: StoreClient, month: string) {
  const readable = withoutHighLevel(store);
  const links = platformLinks(store);
  const win = monthWindow(month);
  const history = historyWindow(shiftMonth(month, -MAX_LOOKBACK_MONTHS), month);
  return withStore(storeAccessFor([store], { team: false }), async (q) => {
    const [kpis, dash, hist] = await Promise.all([
      readKpis(q, [readable], win),
      links.gsc || links.ga || links.gbp ? readDashboardSources(q, readable, win) : Promise.resolve(null),
      links.gsc || links.gbp ? readSearchHistory(q, readable, history) : Promise.resolve(null),
    ]);
    return {
      kpis,
      gsc: links.gsc ? dash?.gsc ?? null : null,
      ga: links.ga ? dash?.ga ?? null : null,
      gbp: links.gbp ? dash?.gbp ?? null : null,
      firstFull: firstFullMonth(hist?.gsc?.daily ?? []),
      gscDaily: links.gsc ? hist?.gsc?.daily ?? [] : [],
      gbpDaily: links.gbp ? hist?.gbp?.daily ?? [] : [],
    };
  });
}
