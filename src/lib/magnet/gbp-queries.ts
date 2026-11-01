import { magnetQuery } from "./db";
import type { MagnetClient, WindowRange } from "./types";
import type { GbpKeywordRow, GbpSection, GbpTotals } from "./detailed-types";

export type { GbpTotals } from "./detailed-types";

type AnyRow = Record<string, unknown>;
const num = (v: unknown): number => {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const STALE_DAYS = 7;
const DAY_MS = 86_400_000;

// ── date helpers (UTC, YYYY-MM-DD) ─────────────────────────────────────────────

function toMs(d: string): number {
  return Date.parse(`${d}T00:00:00Z`);
}
function fromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
function shiftDays(d: string, n: number): string {
  return fromMs(toMs(d) + n * DAY_MS);
}
function firstOfMonth(d: string): string {
  return `${d.slice(0, 7)}-01`;
}
function prevMonth(monthStart: string): string {
  const dt = new Date(toMs(monthStart));
  dt.setUTCMonth(dt.getUTCMonth() - 1);
  return fromMs(dt.getTime());
}

// ── pure helpers ───────────────────────────────────────────────────────────────

/** Mirrors the Python `normalize_location_id`, deduped, order preserved. */
export function gbpLocationIdsOf(c: Pick<MagnetClient, "gbp_location_ids">): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of (c.gbp_location_ids ?? "").split(",")) {
    let t = raw.trim();
    if (!t) continue;
    const marker = "locations/";
    const i = t.lastIndexOf(marker);
    if (i >= 0) t = t.slice(i + marker.length);
    t = t.trim().replace(/^\/+|\/+$/g, "");
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

/**
 * Locations more than 7 days behind `referenceDate` (default: the newest date
 * in the map; callers pass the newest date across all GBP data).
 */
export function findStaleLocations(
  latestByLocation: Map<string, string>,
  referenceDate?: string
): Set<string> {
  const stale = new Set<string>();
  let ref = referenceDate;
  if (!ref) {
    for (const d of latestByLocation.values()) if (!ref || d > ref) ref = d;
  }
  if (!ref) return stale;
  const cutoff = toMs(ref) - STALE_DAYS * DAY_MS;
  for (const [id, d] of latestByLocation) {
    if (toMs(d) < cutoff) stale.add(id);
  }
  return stale;
}

/**
 * GBP data lags a few days, so shift the window to end at the most common
 * latest date among non-stale locations (never past the original end).
 */
export function alignGbpWindow(
  win: WindowRange,
  latestByLocation: Map<string, string>,
  stale: Set<string>
): { win: WindowRange; dataThrough: string | null } {
  const counts = new Map<string, number>();
  for (const [id, d] of latestByLocation) {
    if (stale.has(id)) continue;
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  if (counts.size === 0) return { win, dataThrough: null };

  let best: string | null = null;
  let bestN = 0;
  for (const [d, n] of counts) {
    if (n > bestN || (n === bestN && best != null && d > best)) {
      best = d;
      bestN = n;
    }
  }
  const latest = best as string;
  const end = shiftDays(latest, 1);
  if (end >= win.currentEnd) {
    const lastDay = shiftDays(win.currentEnd, -1);
    return { win, dataThrough: latest < lastDay ? latest : lastDay };
  }
  const currentStart = shiftDays(end, -win.days);
  const priorStart = shiftDays(currentStart, -win.days);
  return {
    win: {
      ...win,
      currentStart,
      currentEnd: end,
      priorStart,
      priorEnd: currentStart,
    },
    dataThrough: latest,
  };
}

// ── DB ─────────────────────────────────────────────────────────────────────────

export function emptyGbpTotals(): GbpTotals {
  return {
    views: 0,
    viewsSearch: 0,
    viewsMaps: 0,
    viewsMobile: 0,
    viewsDesktop: 0,
    calls: 0,
    websiteClicks: 0,
    directions: 0,
    conversations: 0,
    bookings: 0,
  };
}

function addTotals(a: GbpTotals, b: GbpTotals): GbpTotals {
  return {
    views: a.views + b.views,
    viewsSearch: a.viewsSearch + b.viewsSearch,
    viewsMaps: a.viewsMaps + b.viewsMaps,
    viewsMobile: a.viewsMobile + b.viewsMobile,
    viewsDesktop: a.viewsDesktop + b.viewsDesktop,
    calls: a.calls + b.calls,
    websiteClicks: a.websiteClicks + b.websiteClicks,
    directions: a.directions + b.directions,
    conversations: a.conversations + b.conversations,
    bookings: a.bookings + b.bookings,
  };
}

export function emptyGbpSection(): GbpSection {
  return {
    connected: false,
    hasData: false,
    dataThrough: null,
    summary: { current: emptyGbpTotals(), prior: emptyGbpTotals() },
    daily: [],
    byClient: [],
    keywords: null,
    stale: [],
  };
}

/** Latest metric date per location id. */
export async function gbpLatestDates(locationIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (locationIds.length === 0) return out;
  const rows = await magnetQuery<AnyRow>(
    `SELECT location_id, to_char(max(date), 'YYYY-MM-DD') AS latest
       FROM gbp_daily_metrics
      WHERE location_id = ANY($1::text[])
      GROUP BY location_id`,
    [locationIds]
  );
  for (const r of rows) {
    if (r.latest) out.set(String(r.location_id), String(r.latest));
  }
  return out;
}

/** Newest date across ALL gbp_daily_metrics rows. */
export async function gbpGlobalLatestDate(): Promise<string | null> {
  const rows = await magnetQuery<AnyRow>(
    `SELECT to_char(max(date), 'YYYY-MM-DD') AS latest FROM gbp_daily_metrics`
  );
  const v = rows[0]?.latest;
  return v ? String(v) : null;
}

/** Per-location totals for [start, end). NULLs count as 0. */
export async function gbpTotalsByLocation(
  locationIds: string[],
  start: string,
  end: string
): Promise<Map<string, GbpTotals>> {
  const out = new Map<string, GbpTotals>();
  if (locationIds.length === 0) return out;
  const rows = await magnetQuery<AnyRow>(
    `SELECT location_id,
            COALESCE(SUM(impressions_desktop_maps),0)   AS dm,
            COALESCE(SUM(impressions_desktop_search),0) AS ds,
            COALESCE(SUM(impressions_mobile_maps),0)    AS mm,
            COALESCE(SUM(impressions_mobile_search),0)  AS ms,
            COALESCE(SUM(call_clicks),0)                AS calls,
            COALESCE(SUM(website_clicks),0)             AS web,
            COALESCE(SUM(direction_requests),0)         AS dirs,
            COALESCE(SUM(conversations),0)              AS convs,
            COALESCE(SUM(bookings),0)                   AS books
       FROM gbp_daily_metrics
      WHERE location_id = ANY($1::text[])
        AND date >= $2::date AND date < $3::date
      GROUP BY location_id`,
    [locationIds, start, end]
  );
  for (const r of rows) {
    const dm = num(r.dm), ds = num(r.ds), mm = num(r.mm), ms = num(r.ms);
    out.set(String(r.location_id), {
      views: dm + ds + mm + ms,
      viewsSearch: ds + ms,
      viewsMaps: dm + mm,
      viewsMobile: mm + ms,
      viewsDesktop: dm + ds,
      calls: num(r.calls),
      websiteClicks: num(r.web),
      directions: num(r.dirs),
      conversations: num(r.convs),
      bookings: num(r.books),
    });
  }
  return out;
}

function sumLocations(ids: string[], m: Map<string, GbpTotals>): GbpTotals {
  let t = emptyGbpTotals();
  for (const id of ids) {
    const x = m.get(id);
    if (x) t = addTotals(t, x);
  }
  return t;
}

async function gbpDaily(ids: string[], start: string, end: string) {
  if (ids.length === 0) return [];
  const rows = await magnetQuery<AnyRow>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS d,
            COALESCE(SUM(COALESCE(impressions_desktop_maps,0) + COALESCE(impressions_desktop_search,0)
                       + COALESCE(impressions_mobile_maps,0) + COALESCE(impressions_mobile_search,0)),0) AS views,
            COALESCE(SUM(COALESCE(call_clicks,0) + COALESCE(website_clicks,0) + COALESCE(direction_requests,0)),0) AS actions
       FROM gbp_daily_metrics
      WHERE location_id = ANY($1::text[])
        AND date >= $2::date AND date < $3::date
      GROUP BY date
      ORDER BY date`,
    [ids, start, end]
  );
  return rows.map((r) => ({ date: String(r.d), views: num(r.views), actions: num(r.actions) }));
}

type KwAgg = { impressions: number | null; threshold: number | null };

async function gbpKeywords(ids: string[]): Promise<GbpKeywordRow[]> {
  if (ids.length === 0) return [];
  const thisMonth = firstOfMonth(fromMs(Date.now()));
  const latest = await magnetQuery<AnyRow>(
    `SELECT to_char(max(month), 'YYYY-MM-DD') AS m
       FROM gbp_search_keywords
      WHERE location_id = ANY($1::text[]) AND month < $2::date`,
    [ids, thisMonth]
  );
  const month = latest[0]?.m ? String(latest[0].m) : null;
  if (!month) return [];
  const prior = prevMonth(month);
  const rows = await magnetQuery<AnyRow>(
    `SELECT to_char(month, 'YYYY-MM-DD') AS m, keyword,
            SUM(impressions) AS impressions, MAX(threshold) AS threshold
       FROM gbp_search_keywords
      WHERE location_id = ANY($1::text[]) AND month IN ($2::date, $3::date)
      GROUP BY month, keyword`,
    [ids, month, prior]
  );
  const cur = new Map<string, KwAgg>();
  const pri = new Map<string, KwAgg>();
  for (const r of rows) {
    const agg: KwAgg = {
      impressions: r.impressions == null ? null : num(r.impressions),
      threshold: r.threshold == null ? null : num(r.threshold),
    };
    (String(r.m) === month ? cur : pri).set(String(r.keyword), agg);
  }
  const out: GbpKeywordRow[] = [...cur].map(([keyword, a]) => {
    const p = pri.get(keyword);
    return {
      keyword,
      impressions: a.impressions,
      threshold: a.threshold,
      priorImpressions: p?.impressions ?? null,
      priorThreshold: p?.threshold ?? null,
    };
  });
  out.sort((a, b) => {
    if (a.impressions == null && b.impressions == null) {
      return (b.threshold ?? 0) - (a.threshold ?? 0);
    }
    if (a.impressions == null) return 1;
    if (b.impressions == null) return -1;
    return b.impressions - a.impressions;
  });
  return out.slice(0, 50);
}

/**
 * Summed totals (current + prior) across the clients' non-stale GBP locations,
 * over the aligned window. Same steps as `gbpSection`, each location once.
 */
export async function gbpPortfolioTotals(
  clients: MagnetClient[],
  win: WindowRange
): Promise<{ current: GbpTotals; prior: GbpTotals; hasData: boolean }> {
  const allIds = [...new Set(clients.flatMap((c) => gbpLocationIdsOf(c)))];
  if (allIds.length === 0) {
    return { current: emptyGbpTotals(), prior: emptyGbpTotals(), hasData: false };
  }

  const [latest, globalLatest] = await Promise.all([
    gbpLatestDates(allIds),
    gbpGlobalLatestDate(),
  ]);
  const stale = findStaleLocations(latest, globalLatest ?? undefined);
  const w = alignGbpWindow(win, latest, stale).win;
  const liveIds = allIds.filter((id) => latest.has(id) && !stale.has(id));
  if (liveIds.length === 0) {
    return { current: emptyGbpTotals(), prior: emptyGbpTotals(), hasData: false };
  }

  const [curMap, priMap] = await Promise.all([
    gbpTotalsByLocation(liveIds, w.currentStart, w.currentEnd),
    gbpTotalsByLocation(liveIds, w.priorStart, w.priorEnd),
  ]);
  return {
    current: sumLocations(liveIds, curMap),
    prior: sumLocations(liveIds, priMap),
    hasData: true,
  };
}

export async function gbpSection(
  clients: MagnetClient[],
  win: WindowRange
): Promise<GbpSection> {
  const perClient = clients.map((c) => ({ client: c, ids: gbpLocationIdsOf(c) }));
  const allIds = [...new Set(perClient.flatMap((p) => p.ids))];
  if (allIds.length === 0) return emptyGbpSection();

  const [latest, globalLatest] = await Promise.all([
    gbpLatestDates(allIds),
    gbpGlobalLatestDate(),
  ]);
  const stale = findStaleLocations(latest, globalLatest ?? undefined);
  const aligned = alignGbpWindow(win, latest, stale);
  const w = aligned.win;

  // Locations that have data and are not stale.
  const liveIds = allIds.filter((id) => latest.has(id) && !stale.has(id));

  const staleOut: GbpSection["stale"] = [];
  const staleSeen = new Set<string>();
  for (const p of perClient) {
    for (const id of p.ids) {
      if (stale.has(id) && !staleSeen.has(id)) {
        staleSeen.add(id);
        staleOut.push({
          locationId: id,
          businessName: p.client.business_name ?? p.client.client_name ?? `Client ${p.client.id}`,
          lastDate: latest.get(id) as string,
        });
      }
    }
  }

  const [curMap, priMap, daily, keywords] = await Promise.all([
    gbpTotalsByLocation(liveIds, w.currentStart, w.currentEnd),
    gbpTotalsByLocation(liveIds, w.priorStart, w.priorEnd),
    gbpDaily(liveIds, w.currentStart, w.currentEnd),
    clients.length === 1 ? gbpKeywords(liveIds) : Promise.resolve(null),
  ]);

  const byClient = perClient
    .filter((p) => p.ids.length > 0)
    .map((p) => {
      const ids = p.ids.filter((id) => liveIds.includes(id));
      return {
        magnetClientId: p.client.id,
        businessName: p.client.business_name ?? p.client.client_name ?? `Client ${p.client.id}`,
        hasData: ids.length > 0,
        current: sumLocations(ids, curMap),
        prior: sumLocations(ids, priMap),
      };
    });

  return {
    connected: true,
    hasData: liveIds.length > 0,
    dataThrough: aligned.dataThrough,
    summary: {
      current: sumLocations(liveIds, curMap),
      prior: sumLocations(liveIds, priMap),
    },
    daily,
    byClient,
    keywords,
    stale: staleOut,
  };
}
