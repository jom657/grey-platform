"use server";

// The Analytics module's reads (/analytics). Every client is read from the
// analytics store (src/lib/analytics-store/read.ts), keyed on ClientAccount:
// the team on the reader login, CLIENT users on the tenant login of their
// client's agency. tool:analytics is enforced in loadStoreClients.
import type { Prisma } from "@prisma/client";
import { auth, portalAuth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { loadPortalStoreClients } from "@/lib/portal/analytics";
import { clientScopeWhere, getAgencyScope } from "@/lib/agencies/scope";
import {
  emptyDetailedAnalytics,
  loadStoreClientNames,
  loadStoreClients,
  platformLinks,
  readAiTraffic,
  readCampaigns,
  readChannelTotals,
  readClientRows,
  readCoverage,
  readDetailed,
  readHealthInputs,
  readKpis,
  readLsaAwaitingReply,
  readTopQueries,
  storeAccessFor,
  withStore,
  type ReadAccess,
  type LsaAwaitingRow,
  type StoreClient,
} from "@/lib/analytics-store/read";
import { resolveWindow } from "@/lib/analytics/window";
import { buildClientHealth, coveredPresence, emptyClientHealth } from "@/lib/analytics/health-score";
import { buildOverviewBoard, type OverviewBoard } from "@/lib/analytics/overview-board";
import { buildOverallAnalysis, computeClientHeadline, emptyOverallAnalysis } from "@/lib/analytics/analysis";
import { buildAgencySummary, type AgencySummaryRow } from "@/lib/analytics/agency-summary";
import { isPageSpeedConfigured, fetchSiteHealth } from "@/lib/pagespeed/api";
import type { PsiStrategy, SiteHealthResult, SiteHealthData } from "@/lib/pagespeed/types";
import { agencyHasAiVisibility } from "@/lib/ai-visibility/feature";
import { buildQuestions } from "@/lib/ai-visibility/questions";
import { executeAiVisibilityRun, startAiVisibilityRun } from "@/lib/ai-visibility/runner";
import { buildAiVisibilityView, emptyView, RUN_SELECT, type AiVisibilityLevel, type AiVisibilityState, type AiVisibilityView } from "@/lib/ai-visibility/view";
import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { buildRankTracker, type RankTrackerResult, type RankTrackerData } from "@/lib/dataforseo/rank-tracker";
import { buildBacklinks, type BacklinksResult, type BacklinksData } from "@/lib/dataforseo/backlinks";
import { readSnapshot, writeSnapshot } from "@/lib/analytics-snapshots";
import { readClientHighlights, type ClientHighlights } from "@/lib/reports/highlights";
import { listClientMapGrids } from "@/lib/map-grids/read";
import { forClientView } from "@/lib/map-grids/client-view";
import { gridsWithScans } from "@/lib/map-grids/scans";
import { getPortalMapGrids } from "@/lib/portal/map-grids";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";
import { agencyHasMapGrids } from "@/lib/map-grids/feature";
import { tenantDb } from "@/lib/tenant/db";
import { clientReviews, clientWorkDone, type ActivityDb, type ClientReviews, type WorkDone } from "@/lib/project-analytics/activity";
import type { MapGridView } from "@/lib/map-grids/types";
import type {
  AnalyticsWindow,
  ClientRow,
  CustomRange,
  OverviewKpis,
  PlatformLinks,
  WindowRange,
} from "@/lib/analytics/types";
import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";
import type { ClientHealth, NarrativeBullet, OverallAnalysis } from "@/lib/analytics/analysis-types";

export type { PlatformLinks } from "@/lib/analytics/types";
export type { ClientHighlights } from "@/lib/reports/highlights";

/** Access scope for the analytics surface.
 *  - `admin`  ADMIN / MANAGER: every client (within the agency switcher's view)
 *  - `client` CLIENT: only the ClientAccounts of projects that list them
 *  - `agency` the agency portal (an AGENCY user): only that agency's clients, on
 *    the tenant login
 *  - `teamAgency` ADMIN / MANAGER / MEMBER with an agency picked (switcher): the
 *    client list is the agency's (tenant path, like `agency`), the panels and store
 *    login are the team's (like `admin`). `canWrite` false (MEMBER) = read-only:
 *    stored panels only, no live or refreshed runs. */
type AnalyticsAccess =
  | { kind: "admin" }
  | { kind: "client"; clientIds: string[] }
  | { kind: "agency"; agencyId: string }
  | { kind: "teamAgency"; agencyId: string; canWrite: boolean };

/** Client list from the agency's tenant path (agency portal or a team member inside it). */
type AgencyScoped = Extract<AnalyticsAccess, { kind: "agency" | "teamAgency" }>;
const agencyScoped = (a: AnalyticsAccess): a is AgencyScoped => a.kind === "agency" || a.kind === "teamAgency";

/** The team's rights (store reader login, project links, competitors): admin and teamAgency. */
const teamRights = (a: AnalyticsAccess): boolean => a.kind === "admin" || a.kind === "teamAgency";

/** A costly live run (a refresh, or no stored snapshot yet): refused for a read-only team MEMBER. */
function assertMayRunLive(access: AnalyticsAccess): void {
  if (access.kind === "teamAgency" && !access.canWrite) throw new Error(TEAM_READ_ONLY);
}

async function clientIdsOfUser(userId: string): Promise<string[]> {
  const projects = await prisma.project.findMany({
    where: { clientUsers: { some: { id: userId } }, clientAccountId: { not: null } },
    select: { clientAccountId: true },
  });
  return [...new Set(projects.flatMap((p) => (p.clientAccountId ? [p.clientAccountId] : [])))];
}

async function requireAnalyticsAccess(): Promise<AnalyticsAccess> {
  const session = await auth();
  if (!session?.user?.id) {
    // auth() is null for AGENCY users: the portal's own login. agencyId comes from it only.
    const portal = await portalAuth();
    if (portal) return { kind: "agency", agencyId: portal.agencyId };
    throw new Error("Unauthorized");
  }
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true, isActive: true } });
  const role = user?.role ?? "";
  if (role === "ADMIN" || role === "MANAGER" || role === "MEMBER") {
    // An agency picked in the switcher: that agency's clients only. MEMBERs read only there, and
    // only an active ADMIN/MANAGER may write (same rule as teamMayConnectReportingLogin).
    const agencyId = await getAgencyScope();
    if (agencyId) return { kind: "teamAgency", agencyId, canWrite: role !== "MEMBER" && user?.isActive === true };
    if (role !== "MEMBER") return { kind: "admin" };
  }
  if (role === "CLIENT") return { kind: "client", clientIds: await clientIdsOfUser(session.user.id) };
  throw new Error("Forbidden");
}

/** A caller-supplied client id the user may see; CLIENT users fall back to their first client. */
function effectiveClientId(access: AnalyticsAccess, requested: string | null | undefined): string | null {
  const id = typeof requested === "string" && requested.trim() ? requested.trim() : null;
  // Agency: ownership is checked against the agency's own list in clientsInView.
  if (access.kind === "admin" || agencyScoped(access)) return id;
  if (access.clientIds.length === 0) return null;
  return id != null && access.clientIds.includes(id) ? id : access.clientIds[0];
}

function isStoreConfigured(): boolean {
  return !!process.env.ANALYTICS_READER_URL && !!process.env.ANALYTICS_TENANT_URL;
}

/**
 * The analytics clients a request covers: one client when asked for one (even
 * an archived one), otherwise every active client, within the agency switcher's
 * view. CLIENT users only ever get their own client; with none they get nothing.
 */
async function clientsInView(
  access: AnalyticsAccess,
  clientId: string | null
): Promise<{ clients: StoreClient[]; agencyEmpty: boolean; store: ReadAccess | null }> {
  if (agencyScoped(access)) {
    // Only the agency's own clients (tenantDb). A client id that isn't theirs finds nothing
    // and falls back to the overview, never to that client's data. Agencies see everything
    // about their own clients, HighLevel included (Jom, 2026-12-05).
    const own = clientId != null ? await loadPortalStoreClients(access.agencyId, { clientId }) : null;
    const found = own?.find((c) => c.id === clientId);
    const clients = found ? [found] : await loadPortalStoreClients(access.agencyId, { activeOnly: true });
    if (!clients || clients.length === 0) return { clients: [], agencyEmpty: true, store: null };
    // A team member inside the agency keeps the team's reader login (the client list is still the tenant's).
    return { clients, agencyEmpty: false, store: storeAccessFor(clients, { team: access.kind === "teamAgency" }) };
  }
  if (access.kind === "client") {
    if (clientId == null || !access.clientIds.includes(clientId)) return { clients: [], agencyEmpty: true, store: null };
    const clients = await loadStoreClients({ id: clientId });
    return { clients, agencyEmpty: clients.length === 0, store: clients.length ? storeAccessFor(clients, { team: false }) : null };
  }
  const scope = await getAgencyScope();
  const where: Prisma.ClientAccountWhereInput = {
    ...clientScopeWhere(scope),
    ...(clientId != null ? { id: clientId } : { status: "ACTIVE" }),
  };
  const clients = await loadStoreClients(where);
  return { clients, agencyEmpty: !!scope && clients.length === 0, store: { kind: "team" } };
}

/** First project per client, for links from the tables. */
async function projectLookup(clientIds: string[]): Promise<Map<string, { projectId: string; projectName: string }>> {
  const out = new Map<string, { projectId: string; projectName: string }>();
  if (clientIds.length === 0) return out;
  const projects = await prisma.project.findMany({
    where: { clientAccountId: { in: clientIds } },
    select: { id: true, name: true, clientAccountId: true },
    orderBy: { createdAt: "asc" },
  });
  for (const p of projects) {
    if (p.clientAccountId && !out.has(p.clientAccountId)) out.set(p.clientAccountId, { projectId: p.id, projectName: p.name });
  }
  return out;
}

/** `projectLinks: false` (agency portal): no links into team projects. */
async function healthFor(
  store: ReadAccess,
  clients: StoreClient[],
  win: WindowRange,
  label: string,
  opts: { projectLinks?: boolean } = {}
): Promise<ClientHealth> {
  const [{ inputs, cov }, lookup] = await Promise.all([
    withStore(store, async (q) => {
      const [inputs, cov] = await Promise.all([readHealthInputs(q, clients, win), readCoverage(q, clients, win)]);
      return { inputs, cov };
    }),
    opts.projectLinks === false ? new Map<string, { projectId: string; projectName: string }>() : projectLookup(clients.map((c) => c.id)),
  ]);
  return buildClientHealth(
    inputs.map((i) => ({
      ...i,
      // A source whose prior window isn't stored yet would score as huge growth: treat it as absent.
      present: coveredPresence(i.present, cov.get(i.clientId) ?? {}),
      projectId: lookup.get(i.clientId)?.projectId ?? null,
      projectName: lookup.get(i.clientId)?.projectName ?? null,
    })),
    label
  );
}

export type AnalyticsOverview = {
  configured: boolean;
  window: AnalyticsWindow;
  windowLabel: string;
  kpis: OverviewKpis;
  clients: ClientRow[];
  /** Clients with no project linked yet (banner for admins). */
  unlinkedClientCount: number;
  /** The switcher's agency has no analytics clients to show. */
  agencyEmpty?: boolean;
};

export type DetailedAnalyticsResult = {
  configured: boolean;
  window: AnalyticsWindow;
  windowLabel: string;
  detailed: DetailedAnalytics;
};

export type OverallAnalysisResult = {
  configured: boolean;
  window: AnalyticsWindow;
  windowLabel: string;
  analysis: OverallAnalysis;
};

export type ClientHealthResult = {
  configured: boolean;
  window: AnalyticsWindow;
  windowLabel: string;
  health: ClientHealth;
};

const LABELS: Record<AnalyticsWindow, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  mtd: "Month to date",
  custom: "Custom range",
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Window key + custom range → effective window, its range and label. */
function windowOf(windowKey: unknown, customRange?: CustomRange) {
  const key: AnalyticsWindow =
    windowKey === "7d" || windowKey === "30d" || windowKey === "mtd" || windowKey === "custom" ? windowKey : "30d";
  let custom: CustomRange | undefined;
  if (customRange && ISO_DATE.test(customRange.start) && ISO_DATE.test(customRange.end)) {
    custom =
      customRange.end < customRange.start
        ? { start: customRange.end, end: customRange.start }
        : { start: customRange.start, end: customRange.end };
  }
  const window: AnalyticsWindow = key === "custom" && !custom ? "30d" : key;
  const range = resolveWindow(window, new Date(), custom);
  const windowLabel = window === "custom" && custom ? `${custom.start} → ${custom.end}` : LABELS[window];
  return { window, range, windowLabel };
}

// ── Home ─────────────────────────────────────────────────────────────────────

export type HomeAnalyticsScope = "global" | "client" | "client-empty" | "agency-empty";

/**
 * Headline KPIs for the Home page (last 30 days): any signed-in team member
 * gets the portfolio (or the switcher's agency) with the narrative; CLIENT
 * users get their own client's KPIs with a short headline.
 */
export async function getHomeAnalyticsKpis(): Promise<{
  configured: boolean;
  scope: HomeAnalyticsScope;
  windowLabel: string;
  kpis: OverviewKpis;
  analysis: OverallAnalysis;
  headline: NarrativeBullet[];
}> {
  const label = LABELS["30d"];
  const range = resolveWindow("30d", new Date());
  const base = {
    configured: false,
    scope: "global" as HomeAnalyticsScope,
    windowLabel: label,
    kpis: emptyKpis(range.days),
    analysis: emptyOverallAnalysis(label),
    headline: [] as NarrativeBullet[],
  };
  const session = await auth();
  if (!session?.user?.id) return base;
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (!user || !isStoreConfigured()) return base;

  if (user.role === "CLIENT") {
    const ids = await clientIdsOfUser(session.user.id);
    const all = ids.length ? await loadStoreClients({ id: { in: ids }, status: "ACTIVE" }) : [];
    // One agency per tenant read: a client user's clients share their agency.
    const clients = all.filter((c) => c.agencyKey === all[0]?.agencyKey);
    if (clients.length === 0) return { ...base, configured: true, scope: "client-empty" };
    const store = storeAccessFor(clients, { team: false });
    const [kpis, health] = await Promise.all([
      withStore(store, (q) => readKpis(q, clients, range)),
      healthFor(store, clients, range, label),
    ]);
    return { ...base, configured: true, scope: "client", kpis, headline: computeClientHeadline(health.rows, label) };
  }

  const scope = await getAgencyScope();
  const clients = await loadStoreClients({ ...clientScopeWhere(scope), status: "ACTIVE" });
  if (clients.length === 0 && scope) return { ...base, configured: true, scope: "agency-empty" };
  const store: ReadAccess = { kind: "team" };
  const [kpis, health] = await Promise.all([
    withStore(store, (q) => readKpis(q, clients, range)),
    healthFor(store, clients, range, label),
  ]);
  return { ...base, configured: true, scope: "global", kpis, analysis: buildOverallAnalysis(health, label) };
}

// ── Overview ─────────────────────────────────────────────────────────────────

export async function getAnalyticsOverview(
  windowKey: AnalyticsWindow = "30d",
  customRange?: CustomRange,
  clientId?: string | null
): Promise<AnalyticsOverview> {
  const access = await requireAnalyticsAccess();
  const scoped = effectiveClientId(access, clientId);
  const { window, range, windowLabel } = windowOf(windowKey, customRange);
  const blank = { window, windowLabel, kpis: emptyKpis(range.days), clients: [], unlinkedClientCount: 0 };
  if (!isStoreConfigured()) return { configured: false, ...blank };

  const { clients, agencyEmpty, store } = await clientsInView(access, scoped);
  if (agencyEmpty || !store) return { configured: true, ...blank, agencyEmpty: true };

  const [kpis, rows, lookup] = await Promise.all([
    withStore(store, (q) => readKpis(q, clients, range)),
    withStore(store, (q) => readClientRows(q, clients, range)),
    // The agency portal has no team projects to link to (a team viewer does).
    access.kind === "agency" ? Promise.resolve(new Map<string, { projectId: string; projectName: string }>()) : projectLookup(clients.map((c) => c.id)),
  ]);
  const rowsOut: ClientRow[] = rows
    .map((r) => ({
      ...r,
      projectId: lookup.get(r.clientId)?.projectId ?? null,
      projectName: lookup.get(r.clientId)?.projectName ?? null,
    }))
    .sort((a, b) => b.spend - a.spend || b.leads - a.leads);

  return {
    configured: true,
    window,
    windowLabel,
    kpis,
    clients: rowsOut,
    unlinkedClientCount: access.kind === "agency" ? 0 : rowsOut.filter((c) => !c.projectId).length,
  };
}

/** The per-platform blocks for the clients in view (fetched after the KPIs). */
export async function getDetailedOverview(
  windowKey: AnalyticsWindow = "30d",
  customRange?: CustomRange,
  clientId?: string | null
): Promise<DetailedAnalyticsResult> {
  const access = await requireAnalyticsAccess();
  const scoped = effectiveClientId(access, clientId);
  const { window, range, windowLabel } = windowOf(windowKey, customRange);
  if (!isStoreConfigured()) return { configured: false, window, windowLabel, detailed: emptyDetailedAnalytics("All clients") };

  const { clients, agencyEmpty, store } = await clientsInView(access, scoped);
  if (agencyEmpty || !store) return { configured: true, window, windowLabel, detailed: emptyDetailedAnalytics("All clients") };
  const label =
    scoped == null
      ? "All clients"
      : agencyScoped(access) && !(clients.length === 1 && clients[0].id === scoped)
        ? "All clients" // not this agency's client: the overview
        : clients[0]?.businessName ?? "Client";
  const detailed = await withStore(store, (q) => readDetailed(q, clients, range, label));
  return { configured: true, window, windowLabel, detailed };
}

/** Winners, needs attention and the narrative. Agencies get their own clients'; empty for CLIENT users. */
export async function getOverallAnalysis(
  windowKey: AnalyticsWindow = "30d",
  customRange?: CustomRange,
  clientId?: string | null
): Promise<OverallAnalysisResult> {
  const access = await requireAnalyticsAccess();
  const { window, range, windowLabel } = windowOf(windowKey, customRange);
  const configured = isStoreConfigured();
  if (access.kind === "client" || !configured) {
    return { configured, window, windowLabel, analysis: emptyOverallAnalysis(windowLabel) };
  }
  const { clients, agencyEmpty, store } = await clientsInView(access, effectiveClientId(access, clientId));
  if (agencyEmpty || !store) return { configured, window, windowLabel, analysis: emptyOverallAnalysis(windowLabel) };
  const health = await healthFor(store, clients, range, windowLabel, { projectLinks: access.kind !== "agency" });
  return { configured, window, windowLabel, analysis: buildOverallAnalysis(health, windowLabel) };
}

/** Per-client health score and tier. Agencies get their own clients'; empty for CLIENT users. */
export async function getClientHealth(
  windowKey: AnalyticsWindow = "30d",
  customRange?: CustomRange,
  clientId?: string | null
): Promise<ClientHealthResult> {
  const access = await requireAnalyticsAccess();
  const { window, range, windowLabel } = windowOf(windowKey, customRange);
  const configured = isStoreConfigured();
  if (access.kind === "client" || !configured) {
    return { configured, window, windowLabel, health: emptyClientHealth(windowLabel) };
  }
  const { clients, agencyEmpty, store } = await clientsInView(access, effectiveClientId(access, clientId));
  if (agencyEmpty || !store) return { configured, window, windowLabel, health: emptyClientHealth(windowLabel) };
  const health = await healthFor(store, clients, range, windowLabel, { projectLinks: access.kind !== "agency" });
  return { configured, window, windowLabel, health };
}

// ── All clients: the overview board ──────────────────────────────────────────

export type OverviewBoardResult = { configured: boolean; windowLabel: string; board: OverviewBoard | null };

/** The "All clients" board. Team and agencies (their own clients); CLIENT users get none. No project links. */
export async function getOverviewBoard(
  windowKey: AnalyticsWindow = "30d",
  customRange?: CustomRange
): Promise<OverviewBoardResult> {
  const access = await requireAnalyticsAccess();
  const { range, windowLabel } = windowOf(windowKey, customRange);
  const configured = isStoreConfigured();
  if (access.kind === "client" || !configured) return { configured, windowLabel, board: null };
  const { clients, agencyEmpty, store } = await clientsInView(access, null);
  if (agencyEmpty || !store) return { configured, windowLabel, board: null };
  const [cov, inputs, rows, campaigns, channels, aiTraffic] = await withStore(store, (q) =>
    Promise.all([
      readCoverage(q, clients, range),
      readHealthInputs(q, clients, range),
      readClientRows(q, clients, range),
      readCampaigns(q, clients, range),
      readChannelTotals(q, clients, range),
      readAiTraffic(q, clients, range),
    ])
  );
  const health = buildClientHealth(
    inputs.map((i) => ({
      ...i,
      // A source whose prior window isn't stored yet would score as huge growth: treat it as absent.
      present: coveredPresence(i.present, cov.get(i.clientId) ?? {}),
      projectId: null,
      projectName: null,
    })),
    windowLabel
  );
  const board = buildOverviewBoard({
    health,
    rows: rows.map((r) => ({ ...r, projectId: null, projectName: null })),
    coverage: cov,
    campaigns,
    channels,
    aiTraffic,
  });
  return { configured, windowLabel, board };
}

// ── All agencies: the per-agency summary ─────────────────────────────────────

export type AgencySummaryResult = {
  configured: boolean;
  windowLabel: string;
  rows: AgencySummaryRow[];
};

/**
 * One row per agency (all agencies, on purpose: the switcher is display only),
 * from every active analytics client's Health Score. ADMIN / MANAGER only.
 */
export async function getAgencySummary(windowKey: AnalyticsWindow = "30d"): Promise<AgencySummaryResult> {
  const access = await requireAnalyticsAccess();
  // A scoped ADMIN / MANAGER keeps it (all agencies on purpose); a MEMBER never had it.
  if (access.kind !== "admin" && !(access.kind === "teamAgency" && access.canWrite)) throw new Error("Forbidden");
  const { range, windowLabel } = windowOf(windowKey);
  const agencies = await prisma.agency.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  if (!isStoreConfigured()) return { configured: false, windowLabel, rows: buildAgencySummary(agencies, [], new Map()) };
  const clients = await loadStoreClients({ status: "ACTIVE" });
  const health = clients.length ? await healthFor({ kind: "team" }, clients, range, windowLabel) : null;
  const owner = new Map(clients.map((c) => [c.id, c.agencyId]));
  return { configured: true, windowLabel, rows: buildAgencySummary(agencies, health?.rows ?? [], owner) };
}

// ── Single client: connections and on-demand panels ─────────────────────────

export type GeogridLink = { label: string; url: string };

export type LocalPresence = {
  configured: boolean;
  geogridLinks: GeogridLink[];
  adviceLocalLink: string | null;
  links: PlatformLinks;
};

/** One client the caller may see (tool:analytics enforced), or a thrown Forbidden. */
async function requireOneClient(clientId: string): Promise<StoreClient> {
  return (await requireOneClientWithAccess(clientId)).client;
}

async function requireOneClientWithAccess(clientId: string): Promise<{ client: StoreClient; access: AnalyticsAccess }> {
  const access = await requireAnalyticsAccess();
  if (agencyScoped(access)) {
    // Only this agency's own client (tenantDb).
    const [own] = (await loadPortalStoreClients(access.agencyId, { clientId })) ?? [];
    if (!own || own.id !== clientId) throw new Error("Forbidden: client not in your scope.");
    return { client: own, access };
  }
  if (access.kind === "client" && !access.clientIds.includes(clientId)) {
    throw new Error("Forbidden: client not in your scope.");
  }
  const [client] = await loadStoreClients({ id: clientId });
  if (!client) throw new Error("Forbidden: client not in your scope.");
  return { client, access };
}

/**
 * One client's map grids with a scan (Overview summary + Map Tracker tab), `[]` when the agency lacks
 * `tool:map-grids`. Team and agency staff get competitors; agencies read through tenantDb; CLIENT users
 * get the client view (no competitors, errors, cost or schedule).
 */
export async function getClientMapGrids(clientId: string): Promise<MapGridView[]> {
  const { access } = await requireOneClientWithAccess(clientId);
  if (access.kind === "agency") return gridsWithScans(await getPortalMapGrids(access.agencyId, clientId));
  // A team viewer inside the agency: the team's view (competitors, raw scan errors), through tenantDb.
  if (access.kind === "teamAgency") return gridsWithScans(await getPortalMapGrids(access.agencyId, clientId, { rawErrors: true }));
  const grids = await listClientMapGrids(clientId, { includeCompetitors: access.kind === "admin" });
  return gridsWithScans(access.kind === "admin" ? grids : grids.map(forClientView));
}

/** One client's Before vs after + Keyword rankings (stored data). Agencies: own clients only, tenant login. */
export async function getClientHighlights(clientId: string): Promise<ClientHighlights> {
  const { client, access } = await requireOneClientWithAccess(clientId);
  return readClientHighlights(client, storeAccessFor([client], { team: teamRights(access) }));
}

export type ClientActivity = {
  /** Google rating; null when no review is stored. CLIENT users get it without the reply list. */
  reviews: ClientReviews | null;
  /** Local Services message leads waiting for a reply (last 30 days). Team and agency only: null for clients. */
  lsaAwaiting: LsaAwaitingRow[] | null;
  /** Finished tasks, posts, photos, fixes and review replies in the period. Team and agency only. */
  workDone: WorkDone | null;
  /** Where to set up a map grid, when the client's agency has map grids and the client has none
   *  with a scan yet. Team and agency only. */
  mapGridSetupHref: string | null;
};

const AWAITING_DAYS = 30;

/**
 * One client's reviews, unanswered Local Services messages, work done and the map grid set-up
 * link for the /analytics Overview. Agencies: own client only, through tenantDb and the tenant
 * store login. Each part fails on its own (null).
 */
export async function getClientActivity(
  clientId: string,
  windowKey: AnalyticsWindow = "30d",
  customRange?: CustomRange
): Promise<ClientActivity> {
  const { client, access } = await requireOneClientWithAccess(clientId);
  const { range } = windowOf(windowKey, customRange);
  const period = { start: new Date(`${range.currentStart}T00:00:00Z`), end: new Date(`${range.currentEnd}T00:00:00Z`) };
  const staff = access.kind !== "client";
  const db: ActivityDb = access.kind === "agency" ? tenantDb(access.agencyId) : prisma;
  const since = new Date(Date.now() - AWAITING_DAYS * 86_400_000).toISOString().slice(0, 10);

  const [reviews, lsaAwaiting, work, mapGridSetupHref] = await Promise.all([
    activityPart("reviews", () => clientReviews(db, client.id, period)),
    staff && isStoreConfigured()
      ? activityPart("lsa", () => withStore(storeAccessFor([client], { team: access.kind === "admin" }), (q) => readLsaAwaitingReply(q, client, since)))
      : null,
    staff ? activityPart("work", () => clientWorkDone(db, client.id, period.start, period.end)) : null,
    staff ? activityPart("map grid link", () => mapGridSetupLink(client, access)) : null,
  ]);
  return {
    reviews: reviews && !staff ? { ...reviews, awaiting: 0, awaitingRecent: [] } : reviews,
    lsaAwaiting,
    workDone: work,
    mapGridSetupHref,
  };
}

async function activityPart<T>(name: string, fn: () => Promise<T | null>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[analytics] client activity ${name} failed:`, err instanceof Error ? err.message : "error");
    return null;
  }
}

async function mapGridSetupLink(client: StoreClient, access: AnalyticsAccess): Promise<string | null> {
  if (!(await agencyHasMapGrids(client.agencyId))) return null;
  if (access.kind === "agency") {
    const grids = gridsWithScans(await getPortalMapGrids(access.agencyId, client.id));
    return grids.length > 0 ? null : `/portal/clients/${client.id}?tab=results`;
  }
  const grids = gridsWithScans(await listClientMapGrids(client.id, { includeCompetitors: false }));
  if (grids.length > 0) return null;
  const project = await prisma.project.findFirst({ where: { clientAccountId: client.id }, select: { id: true }, orderBy: { createdAt: "asc" } });
  return project ? `/projects/${project.id}?tab=analytics` : null;
}

/**
 * The client's connected platforms (the source navbar hides the rest; the
 * By-Source grid shows "Not connected"). Geogrid / AdviceLocal embeds came
 * from the magnet clients row and have no platform home yet: always empty.
 */
export async function getClientLocalPresence(clientId: string): Promise<LocalPresence> {
  const client = await requireOneClient(clientId);
  return { configured: true, geogridLinks: [], adviceLocalLink: null, links: platformLinks(client) };
}

/** Site Health (PageSpeed) for one client's website; cached snapshot unless refreshed. */
export async function getSiteHealth(
  clientId: string,
  strategy: PsiStrategy = "mobile",
  opts?: { refresh?: boolean }
): Promise<SiteHealthResult> {
  const { client, access } = await requireOneClientWithAccess(clientId);
  if (!isPageSpeedConfigured()) return { configured: false, reason: "env-missing" };
  // Snapshots are keyed by the client's analytics key (AnalyticsSnapshot.magnetClientId column until C6c).
  if (!opts?.refresh) {
    const snap = await readSnapshot<SiteHealthData>(client.clientKey, "site-health", strategy);
    if (snap) return { configured: true, ...snap.payload, fetchedAt: snap.fetchedAt.toISOString() };
  }
  const website = client.website?.trim();
  if (!website) return { configured: false, reason: "no-website" };
  assertMayRunLive(access);
  const data = await fetchSiteHealth(website, strategy, { bypassCache: true });
  const fetchedAt = await writeSnapshot(client.clientKey, "site-health", strategy, data);
  return { configured: true, ...data, fetchedAt: fetchedAt.toISOString() };
}

/** Who sees what on AI visibility: the team (also inside an agency), agency staff, or the client. */
function aiLevel(access: AnalyticsAccess): AiVisibilityLevel {
  if (access.kind === "admin" || access.kind === "teamAgency") return "team";
  return access.kind === "agency" ? "staff" : "client";
}

const AI_HISTORY_MS = 400 * 86_400_000;

/**
 * AI visibility for one client: stored checks only, never a paid call. Agencies read through tenantDb.
 * `state: "off"` when the agency doesn't have tool:ai-visibility (the tab is then hidden for agencies and clients).
 */
export async function getAiVisibility(clientId: string): Promise<AiVisibilityView> {
  const { client, access } = await requireOneClientWithAccess(clientId);
  if (!(await agencyHasAiVisibility(client.agencyId))) return emptyView("off");
  const level = aiLevel(access);
  const runsArgs = {
    where: { clientAccountId: client.id, startedAt: { gte: new Date(Date.now() - AI_HISTORY_MS) } },
    orderBy: { startedAt: "desc" as const },
    take: 60,
    select: RUN_SELECT,
  };
  const scoped = agencyScoped(access) ? tenantDb(access.agencyId) : null;
  const runs = scoped ? await scoped.aiVisibilityRun.findMany(runsArgs) : await prisma.aiVisibilityRun.findMany(runsArgs);
  let state: AiVisibilityState = "none";
  if (level !== "client") {
    const rowArgs = { where: { id: client.id }, select: { brain: true, serviceArea: true, address: true } };
    const row = scoped ? await scoped.clientAccount.findUnique(rowArgs) : await prisma.clientAccount.findUnique(rowArgs);
    if (!isDataForSeoConfigured()) state = "not-configured";
    else if (!row || buildQuestions({ brain: row.brain, serviceArea: row.serviceArea, address: row.address }).length === 0) state = "no-services";
  }
  const view = buildAiVisibilityView(runs, level, { now: new Date(), state });
  view.canRefresh = level !== "client" && (access.kind !== "teamAgency" || access.canWrite);
  return view;
}

/** Start an AI visibility check now (once a day per client). Team ADMIN/MANAGER and agency staff; never CLIENT users. */
export async function refreshAiVisibility(clientId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { client, access } = await requireOneClientWithAccess(clientId);
  if (access.kind === "client") throw new Error("Forbidden: clients can't refresh AI visibility.");
  assertMayRunLive(access);
  const userId = access.kind === "agency" ? ((await portalAuth())?.userId ?? null) : ((await auth())?.user?.id ?? null);
  const started = await startAiVisibilityRun(client.id, userId);
  if (!started.ok) return started;
  void executeAiVisibilityRun(started.runId);
  return { ok: true };
}

/** Rank Tracker: live SERP positions for the client's top Search Console queries (from the store). */
export async function getRankTracker(clientId: string, opts?: { refresh?: boolean }): Promise<RankTrackerResult> {
  const { client, access } = await requireOneClientWithAccess(clientId);
  if (!isDataForSeoConfigured()) return { configured: false, reason: "no-key" };
  if (!opts?.refresh) {
    const snap = await readSnapshot<RankTrackerData>(client.clientKey, "rank-tracker");
    if (snap) return { configured: true, ...snap.payload, fetchedAt: snap.fetchedAt.toISOString() };
  }
  const website = client.website?.trim();
  if (!website) return { configured: false, reason: "no-website" };
  const keywords = isStoreConfigured()
    ? await withStore(storeAccessFor([client], { team: teamRights(access) }), (q) => readTopQueries(q, client))
    : [];
  if (keywords.length === 0) return { configured: false, reason: "no-keywords" };
  assertMayRunLive(access);
  const data = await buildRankTracker(website, keywords, { bypassCache: true, cacheKey: client.clientKey });
  const fetchedAt = await writeSnapshot(client.clientKey, "rank-tracker", "", data);
  return { configured: true, ...data, fetchedAt: fetchedAt.toISOString() };
}

/** Backlink profile for one client's website (DataForSEO). */
export async function getBacklinks(clientId: string, opts?: { refresh?: boolean }): Promise<BacklinksResult> {
  const { client, access } = await requireOneClientWithAccess(clientId);
  if (!isDataForSeoConfigured()) return { configured: false, reason: "no-key" };
  if (!opts?.refresh) {
    const snap = await readSnapshot<BacklinksData>(client.clientKey, "backlinks");
    if (snap) return { configured: true, ...snap.payload, fetchedAt: snap.fetchedAt.toISOString() };
  }
  const website = client.website?.trim();
  if (!website) return { configured: false, reason: "no-website" };
  assertMayRunLive(access);
  const data = await buildBacklinks(website, { bypassCache: true, cacheKey: client.clientKey });
  const fetchedAt = await writeSnapshot(client.clientKey, "backlinks", "", data);
  return { configured: true, ...data, fetchedAt: fetchedAt.toISOString() };
}

/** Clients for the filter chip (CLIENT users: only their own). */
export async function listAnalyticsClientsForPicker(): Promise<
  { id: string; businessName: string; clientName: string | null; website: string | null }[]
> {
  const access = await requireAnalyticsAccess();
  if (agencyScoped(access)) {
    const own = (await loadPortalStoreClients(access.agencyId, { activeOnly: true })) ?? [];
    return own.map((c) => ({ id: c.id, businessName: c.businessName, clientName: null, website: c.website }));
  }
  const where: Prisma.ClientAccountWhereInput =
    access.kind === "client" ? { id: { in: access.clientIds } } : clientScopeWhere(await getAgencyScope());
  const clients = await loadStoreClientNames(where);
  return clients.map((c) => ({ id: c.id, businessName: c.businessName, clientName: null, website: c.website ?? null }));
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function emptyKpis(days: number): OverviewKpis {
  const z = { current: 0, prior: 0, deltaPct: null };
  return {
    spend: { ...z, fb: 0, google: 0, lsa: 0 },
    leads: { ...z, ghlForms: 0, lsa: 0 },
    calls: { ...z, available: false },
    sessions: { ...z },
    gscClicks: { ...z },
    gscImpressions: { ...z },
    gbpActions: { ...z, hasData: false },
    leadsByDay: Array.from({ length: days }, (_, i) => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - (days - 1 - i));
      return { date: d.toISOString().slice(0, 10), count: 0 };
    }),
  };
}
