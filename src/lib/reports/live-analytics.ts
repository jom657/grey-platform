// The client link's Analytics view: the same stored numbers the agency sees for this client on its
// own Analytics page (tenant login, `live: false`: no live API calls, no HighLevel revenue, no Bing).
// The caller has already authorized the agency (a link token, a signed-in client or a preview).
import { loadPortalStoreClients } from "@/lib/portal/analytics";
import { highLevelAvailable, platformLinks, readDetailed, readKpis, storeAccessFor, withStore } from "@/lib/analytics-store/read";
import { resolveWindow } from "@/lib/analytics/window";
import { readClientHighlights, type ClientHighlights } from "@/lib/reports/highlights";
import { readReportMapGrids } from "@/lib/map-grids/report";
import { gridsWithScans } from "@/lib/map-grids/scans";
import type { MapGridView } from "@/lib/map-grids/types";
import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";
import type { OverviewKpis, PlatformLinks } from "@/lib/analytics/types";
import { pickSource, pickWindow, type ClientSource, type ClientWindow, type ReportView } from "@/components/client-report/views";

export type ClientLiveAnalytics = {
  windowLabel: string;
  kpis: OverviewKpis;
  detailed: DetailedAnalytics;
  highlights: ClientHighlights;
  links: PlatformLinks;
  /** Tabs to show, in order; always starts with "overview". */
  sources: ClientSource[];
  /** Map grids with a scan, latest scan each (client view: no competitors, errors, cost or schedule). Feeds the Overview summary and the Map Tracker tab. */
  mapGrids: MapGridView[];
};

export const CLIENT_WINDOW_LABELS: Record<ClientWindow, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  mtd: "This month",
};

/**
 * The tabs a client sees: connected sources, then HighLevel once it is fetched (forms and calls), else Calls when there are
 * calls, then Map Tracker when a grid has a scan.
 */
export function sourcesOf(links: PlatformLinks, detailed: DetailedAnalytics, mapGrids: MapGridView[] = []): ClientSource[] {
  const calls = detailed.ghlCalls;
  const hasCalls = calls.available && (calls.summary.total > 0 || calls.recent.length > 0);
  const out: ClientSource[] = ["overview"];
  if (links.gsc) out.push("gsc");
  if (links.ga) out.push("ga");
  if (links.gbp) out.push("gbp");
  if (links.googleAds) out.push("google");
  if (links.fb) out.push("fb");
  if (links.lsa) out.push("lsa");
  // HighLevel's tab already holds its calls; the Calls tab is only for calls without it.
  if (links.ghl && highLevelAvailable()) out.push("ghl");
  else if (hasCalls) out.push("calls");
  if (mapGrids.length > 0) out.push("map");
  return out;
}

/** Null when the store isn't set up here, the agency lacks analytics, the client isn't the agency's, or the read fails. */
export async function getClientLiveAnalytics(
  agencyId: string,
  clientAccountId: string,
  window: ClientWindow,
  now: Date = new Date()
): Promise<ClientLiveAnalytics | null> {
  try {
    const clients = await loadPortalStoreClients(agencyId, { clientId: clientAccountId });
    const client = clients?.find((c) => c.id === clientAccountId);
    if (!client) return null;
    const access = storeAccessFor([client], { team: false });
    const range = resolveWindow(window, now);
    const [kpis, detailed, highlights, mapGrids] = await Promise.all([
      withStore(access, (q) => readKpis(q, [client], range)),
      withStore(access, (q) => readDetailed(q, [client], range, client.businessName, { live: false })),
      readClientHighlights(client, access, now),
      // A failed grid read leaves the map out, never the rest of the analytics.
      readReportMapGrids(agencyId, clientAccountId).then(gridsWithScans, (err: unknown) => {
        console.error("[client-report] map grids failed", err instanceof Error ? err.message : "error");
        return [] as MapGridView[];
      }),
    ]);
    const links = platformLinks(client);
    return { windowLabel: CLIENT_WINDOW_LABELS[window], kpis, detailed, highlights, links, sources: sourcesOf(links, detailed, mapGrids), mapGrids };
  } catch (err) {
    console.error("[client-report] live analytics failed", err instanceof Error ? err.message : "error");
    return null;
  }
}

/** The live Analytics view's data, loaded by the page only when the view is analytics or all. */
export type ClientReportAnalytics = { data: ClientLiveAnalytics | null; source: ClientSource; window: ClientWindow };

/**
 * What the report pages pass to ClientReportView: nothing unless the view shows Analytics. Junk
 * `?source=` / `?window=` fall back to the overview and 30 days; the PDF (all) is always the
 * overview at 30 days.
 */
export async function loadReportAnalytics(
  agencyId: string,
  clientAccountId: string,
  view: ReportView,
  params: { source?: unknown; window?: unknown }
): Promise<ClientReportAnalytics | undefined> {
  if (view !== "analytics" && view !== "all") return undefined;
  const window = view === "all" ? "30d" : pickWindow(params.window);
  const data = await getClientLiveAnalytics(agencyId, clientAccountId, window);
  return { data, window, source: data && view === "analytics" ? pickSource(params.source, data.sources) : "overview" };
}
