import { tenantDb } from "@/lib/tenant/db";
import { getAgencyAnalytics } from "@/lib/platform/agency-info";
import {
  STORE_CLIENT_SELECT,
  platformLinks,
  readClientRows,
  readClientSources,
  readKpis,
  storeAccessFor,
  toStoreClient,
  withStore,
  type ClientSourceSections,
  type StoreClient,
} from "@/lib/analytics-store/read";
import { resolveWindow } from "@/lib/analytics/window";
import type { KpiNumbers, OverviewKpis, PlatformLinks } from "@/lib/analytics/types";

// Analytics for the agency portal (portal analytics design, 2026-12-03).
// Clients come from tenantDb(agencyId) only, so another agency's client id
// finds nothing; store reads run on the agency's tenant login (RLS backstop).
// tool:analytics is checked here, server-side. A source the client hasn't
// connected is never queried and never shows as 0. HighLevel and CallRail
// aren't part of the portal for now (Jom, 2026-12-03): Calls always read "not
// available", and leads count LSA only (a client with HighLevel or CallRail
// but no LSA reads "not available"). A store failure degrades to
// { state: "unavailable" } so the rest of the portal still renders.

import { PORTAL_WINDOW_LABEL, type PortalWindow } from "./window";
export { PORTAL_WINDOW_LABEL, parsePortalWindow, type PortalWindow } from "./window";

/**
 * A KPI over the connected sources, or why there's no number:
 * not_connected (no client in view has the source), not_available (not
 * fetched yet: HighLevel before go-live), no_recent_data (connected, but
 * nothing current, e.g. a stale or still-loading Business Profile).
 */
export type PortalCell = KpiNumbers | "not_connected" | "not_available" | "no_recent_data";

export type PortalKpis = {
  leads: PortalCell;
  calls: PortalCell;
  spend: PortalCell;
  gscClicks: PortalCell;
  sessions: PortalCell;
  gbpActions: PortalCell;
};

export type PortalClientHeadline = {
  /** null = "—" (not connected or not available). */
  leads: number | null;
  spend: number | null;
  sessions: number | null;
  gscClicks: number | null;
  links: PlatformLinks;
};

export type PortalAnalyticsHome = {
  state: "ready";
  window: PortalWindow;
  windowLabel: string;
  kpis: PortalKpis;
  /** By ClientAccount id; active clients only. */
  headlines: Record<string, PortalClientHeadline>;
};

export type PortalClientAnalytics = {
  state: "ready";
  window: PortalWindow;
  windowLabel: string;
  links: PlatformLinks;
  kpis: PortalKpis;
  sections: ClientSourceSections;
};

/** The analytics store failed (unreachable, timeout, misconfigured login). */
export type PortalAnalyticsUnavailable = { state: "unavailable" };

const UNAVAILABLE: PortalAnalyticsUnavailable = { state: "unavailable" };

function storeConfigured(): boolean {
  return !!process.env.ANALYTICS_TENANT_URL;
}

/** Leads are shown for the client only from LSA (no HighLevel / CallRail in the portal for now). */
export function leadsCountable(c: StoreClient): boolean {
  return platformLinks(c).lsa;
}

/**
 * The client as the store readers see it in the portal: without its HighLevel
 * and CallRail sources, so they're never queried and HighLevel form leads
 * never reach the Leads number (LSA only). Labels use the full client.
 */
export function withoutHighLevel(c: StoreClient): StoreClient {
  return { ...c, sources: c.sources.filter((s) => s.kind !== "GHL" && s.kind !== "CALLRAIL") };
}

/**
 * The agency's analytics clients, read through tenantDb. Null when the agency
 * doesn't have tool:analytics or the store isn't configured here.
 */
export async function loadPortalStoreClients(
  agencyId: string,
  opts: { clientId?: string; activeOnly?: boolean } = {}
): Promise<StoreClient[] | null> {
  if (!storeConfigured()) return null;
  const agency = await getAgencyAnalytics(agencyId);
  if (!agency?.enabled) return null;
  const rows = await tenantDb(agencyId).clientAccount.findMany({
    where: {
      ...(opts.clientId ? { id: opts.clientId } : {}),
      ...(opts.activeOnly ? { status: "ACTIVE" } : {}),
    },
    select: STORE_CLIENT_SELECT,
    orderBy: { businessName: "asc" },
  });
  return rows.map((r) => toStoreClient(r, agency.analyticsKey));
}

/** OverviewKpis → portal KPIs, with the reason for every missing number. */
export function toPortalKpis(k: OverviewKpis, clients: StoreClient[]): PortalKpis {
  const any = (pick: (c: StoreClient) => boolean) => clients.some(pick);
  const linked = (pick: (l: PlatformLinks) => boolean) => any((c) => pick(platformLinks(c)));
  const cell = ({ current, prior, deltaPct }: KpiNumbers): KpiNumbers => ({ current, prior, deltaPct });
  return {
    leads: any(leadsCountable) ? cell(k.leads) : linked((l) => l.ghl) ? "not_available" : "not_connected",
    calls: "not_available",
    spend: linked((l) => l.googleAds || l.fb) ? cell(k.spend) : "not_connected",
    gscClicks: linked((l) => l.gsc) ? cell(k.gscClicks) : "not_connected",
    sessions: linked((l) => l.ga) ? cell(k.sessions) : "not_connected",
    gbpActions: !linked((l) => l.gbp) ? "not_connected" : k.gbpActions.hasData ? cell(k.gbpActions) : "no_recent_data",
  };
}

async function orUnavailable<T>(label: string, fn: () => Promise<T>): Promise<T | PortalAnalyticsUnavailable> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[portal-analytics] ${label} failed:`, err);
    return UNAVAILABLE;
  }
}

/** Portal home: the agency's portfolio KPIs and each active client's headline numbers. */
export async function getPortalAnalyticsHome(
  agencyId: string,
  window: PortalWindow
): Promise<PortalAnalyticsHome | PortalAnalyticsUnavailable | null> {
  return orUnavailable("home", async () => {
    const clients = await loadPortalStoreClients(agencyId, { activeOnly: true });
    if (!clients) return null;
    const win = resolveWindow(window);
    const base = { state: "ready" as const, window, windowLabel: PORTAL_WINDOW_LABEL[window] };
    if (clients.length === 0) {
      const none = "not_connected" as const;
      return { ...base, kpis: { leads: none, calls: "not_available", spend: none, gscClicks: none, sessions: none, gbpActions: none }, headlines: {} };
    }
    const readable = clients.map(withoutHighLevel);
    const { kpis, rows } = await withStore(storeAccessFor(clients, { team: false }), async (q) => {
      const [kpis, rows] = await Promise.all([readKpis(q, readable, win), readClientRows(q, readable, win)]);
      return { kpis, rows };
    });
    const byId = new Map(rows.map((r) => [r.clientId, r]));
    const headlines: Record<string, PortalClientHeadline> = {};
    for (const c of clients) {
      const l = platformLinks(c);
      const r = byId.get(c.id);
      headlines[c.id] = {
        leads: leadsCountable(c) ? (r?.leads ?? 0) : null,
        spend: l.googleAds || l.fb ? (r?.spend ?? 0) : null,
        sessions: l.ga ? (r?.sessions ?? 0) : null,
        gscClicks: l.gsc ? (r?.gscClicks ?? 0) : null,
        links: l,
      };
    }
    return { ...base, kpis: toPortalKpis(kpis, clients), headlines };
  });
}

const NO_SECTIONS: ClientSourceSections = { gsc: null, ga: null, googleAds: null, lsa: null, gbp: null };

/**
 * One of the agency's clients: KPIs and the per-source blocks. Null for another
 * agency's client or analytics off. `sections: false` skips the per-source reads
 * (the client page shows only the summary; the detail lives on Analytics).
 */
export async function getPortalClientAnalytics(
  agencyId: string,
  clientId: string,
  window: PortalWindow,
  opts: { sections?: boolean } = {}
): Promise<PortalClientAnalytics | PortalAnalyticsUnavailable | null> {
  return orUnavailable("client", async () => {
    const clients = await loadPortalStoreClients(agencyId, { clientId });
    const client = clients?.[0];
    if (!client || client.id !== clientId) return null;
    const win = resolveWindow(window);
    const { kpis, sections } = await withStore(storeAccessFor([client], { team: false }), async (q) => {
      const readable = withoutHighLevel(client);
      const [kpis, sections] = await Promise.all([
        readKpis(q, [readable], win),
        opts.sections === false ? NO_SECTIONS : readClientSources(q, readable, win),
      ]);
      return { kpis, sections };
    });
    return {
      state: "ready" as const,
      window,
      windowLabel: PORTAL_WINDOW_LABEL[window],
      links: platformLinks(client),
      kpis: toPortalKpis(kpis, [client]),
      sections,
    };
  });
}
