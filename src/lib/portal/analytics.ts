import { tenantDb } from "@/lib/tenant/db";
import { getAgencyAnalytics } from "@/lib/platform/agency-info";
import {
  STORE_CLIENT_SELECT,
  highLevelAvailable,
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
// connected is never queried and comes back null ("Not connected" / "—"),
// never 0. HighLevel and CallRail are "not available" until HighLevel is fetched.

export type PortalWindow = "7d" | "30d" | "mtd";

export const PORTAL_WINDOW_LABEL: Record<PortalWindow, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  mtd: "Month to date",
};

export function parsePortalWindow(v: string | undefined | null): PortalWindow {
  return v === "7d" || v === "mtd" ? v : "30d";
}

/** A KPI over the connected sources, or null when no client in view has the source. */
export type PortalMetric = KpiNumbers | null;

export type PortalKpis = {
  leads: PortalMetric;
  spend: PortalMetric;
  gscClicks: PortalMetric;
  sessions: PortalMetric;
  gbpActions: PortalMetric;
  /** HighLevel calls: "not_available" until HighLevel is fetched (go-live). */
  calls: PortalMetric | "not_available";
};

export type PortalClientHeadline = {
  leads: number | null;
  spend: number | null;
  sessions: number | null;
  gscClicks: number | null;
  links: PlatformLinks;
};

export type PortalAnalyticsHome = {
  window: PortalWindow;
  windowLabel: string;
  kpis: PortalKpis;
  /** By ClientAccount id; active clients only. */
  headlines: Record<string, PortalClientHeadline>;
};

export type PortalClientAnalytics = {
  window: PortalWindow;
  windowLabel: string;
  links: PlatformLinks;
  kpis: PortalKpis;
  sections: ClientSourceSections;
};

function storeConfigured(): boolean {
  return !!process.env.ANALYTICS_TENANT_URL;
}

/** Whether leads can be counted for the client: LSA, or HighLevel forms once HighLevel is fetched. */
function leadsConnected(l: PlatformLinks): boolean {
  return l.lsa || (l.ghl && highLevelAvailable());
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

/** OverviewKpis → portal KPIs, with null for sources no client in view has. */
export function toPortalKpis(k: OverviewKpis, clients: StoreClient[]): PortalKpis {
  const links = clients.map(platformLinks);
  const any = (pick: (l: PlatformLinks) => boolean) => links.some(pick);
  const cell = ({ current, prior, deltaPct }: KpiNumbers): KpiNumbers => ({ current, prior, deltaPct });
  return {
    leads: any(leadsConnected) ? cell(k.leads) : null,
    spend: any((l) => l.googleAds || l.fb) ? cell(k.spend) : null,
    gscClicks: any((l) => l.gsc) ? cell(k.gscClicks) : null,
    sessions: any((l) => l.ga) ? cell(k.sessions) : null,
    gbpActions: any((l) => l.gbp) && k.gbpActions.hasData ? cell(k.gbpActions) : null,
    calls: k.calls.available && any((l) => l.ghl) ? cell(k.calls) : "not_available",
  };
}

/** Portal home: the agency's portfolio KPIs and each active client's headline numbers. */
export async function getPortalAnalyticsHome(agencyId: string, window: PortalWindow): Promise<PortalAnalyticsHome | null> {
  const clients = await loadPortalStoreClients(agencyId, { activeOnly: true });
  if (!clients) return null;
  const win = resolveWindow(window);
  const windowLabel = PORTAL_WINDOW_LABEL[window];
  if (clients.length === 0) {
    return {
      window,
      windowLabel,
      kpis: { leads: null, spend: null, gscClicks: null, sessions: null, gbpActions: null, calls: "not_available" },
      headlines: {},
    };
  }
  const { kpis, rows } = await withStore(storeAccessFor(clients, { team: false }), async (q) => {
    const [kpis, rows] = await Promise.all([readKpis(q, clients, win), readClientRows(q, clients, win)]);
    return { kpis, rows };
  });
  const byId = new Map(rows.map((r) => [r.clientId, r]));
  const headlines: Record<string, PortalClientHeadline> = {};
  for (const c of clients) {
    const l = platformLinks(c);
    const r = byId.get(c.id);
    headlines[c.id] = {
      leads: leadsConnected(l) ? (r?.leads ?? 0) : null,
      spend: l.googleAds || l.fb ? (r?.spend ?? 0) : null,
      sessions: l.ga ? (r?.sessions ?? 0) : null,
      gscClicks: l.gsc ? (r?.gscClicks ?? 0) : null,
      links: l,
    };
  }
  return { window, windowLabel, kpis: toPortalKpis(kpis, clients), headlines };
}

/** One of the agency's clients: KPIs and the per-source blocks. Null for another agency's client or analytics off. */
export async function getPortalClientAnalytics(
  agencyId: string,
  clientId: string,
  window: PortalWindow
): Promise<PortalClientAnalytics | null> {
  const clients = await loadPortalStoreClients(agencyId, { clientId });
  const client = clients?.[0];
  if (!client || client.id !== clientId) return null;
  const win = resolveWindow(window);
  const { kpis, sections } = await withStore(storeAccessFor([client], { team: false }), async (q) => {
    const [kpis, sections] = await Promise.all([readKpis(q, [client], win), readClientSources(q, client, win)]);
    return { kpis, sections };
  });
  return {
    window,
    windowLabel: PORTAL_WINDOW_LABEL[window],
    links: platformLinks(client),
    kpis: toPortalKpis(kpis, [client]),
    sections,
  };
}
