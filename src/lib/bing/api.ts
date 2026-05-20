// Bing Webmaster Tools — GetRankAndTrafficStats client.
//
// The endpoint returns up to ~6 months of daily clicks / impressions /
// avg position for a verified siteUrl. We filter by our window client-
// side. Single in-memory cache per (siteUrl) with a 1-hour TTL — Bing
// updates daily, so refreshing more aggressively is wasted load.
//
// Auth: api key in the querystring (per Bing's documented contract).
// Set the env var `BING_WEBMASTER_API_KEY` to enable the integration —
// the section silently skips when it's unset.

const ENDPOINT =
  "https://ssl.bing.com/webmaster/api.svc/json/GetRankAndTrafficStats";
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const FETCH_TIMEOUT_MS = 15_000;

export type BingDailyStat = {
  /** ISO date `YYYY-MM-DD` parsed from Microsoft `/Date(ms+tz)/`. */
  date: string;
  clicks: number;
  impressions: number;
  /** Average position of *clicked* results. 0 when there are no clicks. */
  avgClickPosition: number;
  /** Average position across all impressions. */
  avgImpressionPosition: number;
};

type CacheEntry = { data: BingDailyStat[]; expiresAt: number };

// Cached on the global so HMR + dev server restarts don't blow away
// the cache between requests.
const globalForBing = globalThis as unknown as {
  bingRankTrafficCache: Map<string, CacheEntry> | undefined;
};

function getCache(): Map<string, CacheEntry> {
  if (!globalForBing.bingRankTrafficCache) {
    globalForBing.bingRankTrafficCache = new Map();
  }
  return globalForBing.bingRankTrafficCache;
}

export function isBingConfigured(): boolean {
  return !!process.env.BING_WEBMASTER_API_KEY;
}

/**
 * Ensures `siteUrl` matches the format Bing expects. We tolerate values
 * stored as bare hostnames in the magnet `clients.website` column.
 *
 * Returns null when the input can't be coerced into a URL — caller should
 * skip the fetch entirely.
 */
export function normalizeBingSiteUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withProto);
    // Bing matches against the verified property root — strip trailing slash
    // (their UI displays sites without one).
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

/**
 * Parses Microsoft's `/Date(1234567890000+0800)/` wire format. Returns the
 * date in UTC as ISO `YYYY-MM-DD`. We deliberately use UTC so the same
 * row appears on the same calendar day regardless of the server's TZ.
 */
function parseMsDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = raw.match(/\/Date\((-?\d+)/);
  if (!m) return null;
  const ms = Number(m[1]);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

type RankTrafficResponse = {
  // Bing wraps results in `d`. Shape varies by endpoint:
  //  - older WCF surface: `{ d: [...] }`
  //  - newer surface: `{ d: { results: [...] } }`
  // We handle both.
  d?: unknown;
};

type RankTrafficRow = {
  AvgClickPosition?: number;
  AvgImpressionPosition?: number;
  Clicks?: number;
  Date?: string;
  Impressions?: number;
};

function extractRows(payload: RankTrafficResponse): RankTrafficRow[] {
  const d = payload.d;
  if (Array.isArray(d)) return d as RankTrafficRow[];
  if (d && typeof d === "object" && "results" in d) {
    const r = (d as { results?: unknown }).results;
    if (Array.isArray(r)) return r as RankTrafficRow[];
  }
  return [];
}

/**
 * Fetch the daily rank+traffic series for a site. Returns rows sorted
 * ascending by date. Returns [] (not throwing) for any of:
 *  - API key missing
 *  - siteUrl can't be normalized
 *  - Bing returns 4xx/5xx (logged server-side)
 *  - request times out
 */
export async function fetchBingRankAndTraffic(
  siteUrlInput: string | null | undefined
): Promise<BingDailyStat[]> {
  const apiKey = process.env.BING_WEBMASTER_API_KEY;
  if (!apiKey) return [];

  const siteUrl = normalizeBingSiteUrl(siteUrlInput);
  if (!siteUrl) return [];

  const cache = getCache();
  const now = Date.now();
  const hit = cache.get(siteUrl);
  if (hit && hit.expiresAt > now) return hit.data;

  const url =
    `${ENDPOINT}?siteUrl=${encodeURIComponent(siteUrl)}` +
    `&apikey=${encodeURIComponent(apiKey)}`;

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: ctl.signal,
    });
    if (!res.ok) {
      const body = await res.text();
      console.error(
        `[bing] ${res.status} for ${siteUrl} :: ${body.slice(0, 200)}`
      );
      return [];
    }
    const json = (await res.json()) as RankTrafficResponse;
    const rows = extractRows(json);
    const normalized: BingDailyStat[] = [];
    for (const r of rows) {
      const date = parseMsDate(r.Date);
      if (!date) continue;
      normalized.push({
        date,
        clicks: Number(r.Clicks ?? 0),
        impressions: Number(r.Impressions ?? 0),
        avgClickPosition: Number(r.AvgClickPosition ?? 0),
        avgImpressionPosition: Number(r.AvgImpressionPosition ?? 0),
      });
    }
    normalized.sort((a, b) => (a.date < b.date ? -1 : 1));
    cache.set(siteUrl, { data: normalized, expiresAt: now + CACHE_TTL_MS });
    return normalized;
  } catch (err) {
    console.error(`[bing] fetch failed for ${siteUrl}:`, err);
    return [];
  } finally {
    clearTimeout(timer);
  }
}
