import { crmFetchJson } from "./client";
import type { WindowRange } from "../magnet/types";
import type {
  GhlOpportunitiesSection,
  GhlOpportunityDeal,
} from "../magnet/detailed-types";

// Live GHL opportunity revenue/ROI. Fetched via the wired CRM OAuth (crmFetch),
// single-client only, with a short in-memory cache. No magnet table involved.

const MAX_OPP_PAGES = 5; // 500 deals — bounds runtime for big accounts
const PAGE_LIMIT = 100;
const CACHE_TTL_MS = 15 * 60 * 1000;

type RawOpportunity = {
  id?: string;
  name?: string;
  monetaryValue?: number | string | null;
  status?: string | null;
  createdAt?: string | null;
};

const globalForOpps = globalThis as unknown as {
  ghlOppCache: Map<string, { at: number; deals: RawOpportunity[] }> | undefined;
};
const cache = (globalForOpps.ghlOppCache ??= new Map());

/** Paginate the GHL opportunities search for a location, with a 15-min cache.
 *  Defensive about response shape (GHL nests under `opportunities` + `meta`). */
async function fetchOpportunities(locationId: string): Promise<RawOpportunity[]> {
  const hit = cache.get(locationId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.deals;

  const all: RawOpportunity[] = [];
  let page = 1;
  for (let i = 0; i < MAX_OPP_PAGES; i += 1) {
    const path = `/opportunities/search?location_id=${encodeURIComponent(
      locationId
    )}&limit=${PAGE_LIMIT}&page=${page}`;
    const json = await crmFetchJson<{
      opportunities?: RawOpportunity[];
      meta?: { nextPage?: number | null };
    }>(locationId, path);

    const batch = json.opportunities ?? [];
    all.push(...batch);

    if (batch.length < PAGE_LIMIT) break;
    const next = json.meta?.nextPage;
    if (next == null) break;
    page = typeof next === "number" ? next : page + 1;
  }

  cache.set(locationId, { at: Date.now(), deals: all });
  return all;
}

function toNum(v: number | string | null | undefined): number {
  if (v == null) return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function emptySection(connected: boolean, paidSpend: number): GhlOpportunitiesSection {
  return {
    connected,
    wonRevenue: 0,
    openValue: 0,
    lostValue: 0,
    counts: { won: 0, open: 0, lost: 0, abandoned: 0, total: 0 },
    winRate: 0,
    avgDeal: 0,
    roas: null,
    paidSpend,
    recentWon: [],
  };
}

/** Build the revenue/ROI section for a single client's GHL location. Returns a
 *  `connected: false` section when the location has no token / the call fails. */
export async function buildOpportunitiesSection(
  locationId: string,
  win: WindowRange,
  paidSpend: number
): Promise<GhlOpportunitiesSection> {
  let raw: RawOpportunity[];
  try {
    raw = await fetchOpportunities(locationId);
  } catch {
    // No GhlLocation row / token, or the API errored — surface "not connected".
    return emptySection(false, paidSpend);
  }

  // Filter to deals created in the current window (YYYY-MM-DD string compare —
  // matches how forms/calls window on created_date; current is [start, end)).
  const inWindow = raw.filter((o) => {
    const d = (o.createdAt ?? "").slice(0, 10);
    return d >= win.currentStart && d < win.currentEnd;
  });

  let wonRevenue = 0;
  let openValue = 0;
  let lostValue = 0;
  const counts = { won: 0, open: 0, lost: 0, abandoned: 0, total: 0 };
  const wonDeals: GhlOpportunityDeal[] = [];

  for (const o of inWindow) {
    const status = (o.status ?? "").toLowerCase();
    const value = toNum(o.monetaryValue);
    counts.total += 1;
    if (status === "won") {
      counts.won += 1;
      wonRevenue += value;
      wonDeals.push({
        name: o.name || "(unnamed deal)",
        value,
        status,
        createdAt: o.createdAt ?? "",
      });
    } else if (status === "open") {
      counts.open += 1;
      openValue += value;
    } else if (status === "lost") {
      counts.lost += 1;
      lostValue += value;
    } else if (status === "abandoned") {
      counts.abandoned += 1;
    }
  }

  const decided = counts.won + counts.lost;
  const winRate = decided > 0 ? counts.won / decided : 0;
  const avgDeal = counts.won > 0 ? wonRevenue / counts.won : 0;
  const roas = paidSpend > 0 ? wonRevenue / paidSpend : null;

  wonDeals.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  return {
    connected: true,
    wonRevenue,
    openValue,
    lostValue,
    counts,
    winRate,
    avgDeal,
    roas,
    paidSpend,
    recentWon: wonDeals.slice(0, 10),
  };
}
