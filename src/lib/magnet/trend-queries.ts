import { magnetQuery } from "./db";
import {
  alignGbpWindow,
  findStaleLocations,
  gbpGlobalLatestDate,
  gbpLatestDates,
  gbpLocationIdsOf,
} from "./gbp-queries";
import type { MagnetClient, WindowRange } from "./types";

/**
 * Rolling-bucket trends for one client, used by the project Analytics summary.
 *
 * Buckets are equal-length blocks (7 or 30 days) counted back from the same
 * exclusive end `resolveWindow` uses, so the newest bucket is exactly the
 * /analytics "current" period and the one before it is the "prior" period.
 * GBP buckets end at the lag-aligned GBP end instead (same rule as the
 * Profile actions KPI). Read-only.
 */

export type TrendMetric =
  | "leads"
  | "calls"
  | "profileActions"
  | "profileViews"
  | "gscClicks"
  | "gscImpressions"
  | "position"
  | "sessions"
  | "spend";

/** Oldest → newest. `null` = no rows at all in that bucket (no data yet). */
export type TrendSeries = (number | null)[];

export type ClientTrends = {
  /** Inclusive start / exclusive end of each bucket, oldest → newest. */
  buckets: { start: string; end: string }[];
  /** GBP buckets (lag-aligned), oldest → newest. Null when GBP isn't linked. */
  gbpBuckets: { start: string; end: string }[] | null;
  series: Record<TrendMetric, TrendSeries>;
  /** Newest day with data, per lagged source. */
  gscDataThrough: string | null;
  gbpDataThrough: string | null;
};

type AnyRow = Record<string, unknown>;
const DAY_MS = 86_400_000;
const num = (v: unknown): number => {
  if (v == null) return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

function shiftDays(d: string, n: number): string {
  return new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** `count` buckets of `len` days ending (exclusive) at `end`, oldest → newest. */
export function buildBuckets(
  end: string,
  len: number,
  count: number
): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const e = shiftDays(end, -i * len);
    out.push({ start: shiftDays(e, -len), end: e });
  }
  return out;
}

/**
 * Turn SQL rows of `{ idx, v, n }` (idx 0 = newest bucket) into an
 * oldest → newest series. `zeroFill` → missing buckets are 0 (event
 * counts); otherwise a bucket with no rows is null (daily tables where
 * "no row" means "not loaded yet").
 */
export function toSeries(rows: AnyRow[], count: number, zeroFill: boolean): TrendSeries {
  const out: TrendSeries = Array.from({ length: count }, () => (zeroFill ? 0 : null));
  for (const r of rows) {
    const idx = num(r.idx);
    if (idx < 0 || idx >= count) continue;
    if (!zeroFill && num(r.n) === 0) continue;
    out[count - 1 - idx] = r.v == null ? null : num(r.v);
  }
  return out;
}

/** SQL for the bucket index of a date column; $1 = end (excl.), $2 = bucket length. */
const IDX = (col: string) => `((($1::date - (${col})::date) - 1) / $2::int)`;

async function bucketed(
  ids: (string | number)[],
  sql: string,
  end: string,
  len: number,
  count: number,
  zeroFill: boolean
): Promise<TrendSeries> {
  if (ids.length === 0) return Array.from({ length: count }, () => (zeroFill ? 0 : null));
  const start = shiftDays(end, -len * count);
  const rows = await magnetQuery<AnyRow>(sql, [end, len, start, ids]);
  return toSeries(rows, count, zeroFill);
}

function splitIds(v: string | null): string[] {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function addSeries(a: TrendSeries, b: TrendSeries): TrendSeries {
  return a.map((x, i) => (x == null && b[i] == null ? null : (x ?? 0) + (b[i] ?? 0)));
}

export async function computeClientTrends(
  client: MagnetClient,
  win: WindowRange,
  count = 12
): Promise<ClientTrends> {
  const len = win.days;
  const end = win.currentEnd;
  const ghl = splitIds(client.ghl_location_id);
  const lsa = splitIds(client.lsa_customer_id);
  const fb = splitIds(client.fb_account_id);
  const gads = splitIds(client.google_ads_id);
  const idc = [client.id];
  const gbpIds = gbpLocationIdsOf(client);

  // GBP: same staleness + lag alignment as the Profile actions KPI.
  let gbpEnd: string | null = null;
  let gbpLive: string[] = [];
  let gbpDataThrough: string | null = null;
  if (gbpIds.length > 0) {
    const [latest, globalLatest] = await Promise.all([
      gbpLatestDates(gbpIds),
      gbpGlobalLatestDate(),
    ]);
    const stale = findStaleLocations(latest, globalLatest ?? undefined);
    const aligned = alignGbpWindow(win, latest, stale);
    gbpLive = gbpIds.filter((id) => latest.has(id) && !stale.has(id));
    gbpEnd = aligned.win.currentEnd;
    gbpDataThrough = aligned.dataThrough;
  }

  const [
    forms,
    lsaLeads,
    calls,
    fbSpend,
    gadsSpend,
    sessions,
    gsc,
    gscLatest,
    gbp,
  ] = await Promise.all([
    bucketed(
      ghl,
      `SELECT ${IDX("created_date")} AS idx, COUNT(*)::int AS v, COUNT(*)::int AS n
         FROM ghl_forms_submitted
        WHERE location_id = ANY($4::text[])
          AND created_date >= $3::date AND created_date < $1::date
        GROUP BY 1`,
      end, len, count, true
    ),
    bucketed(
      lsa,
      `SELECT ${IDX("date")} AS idx, COUNT(*)::int AS v, COUNT(*)::int AS n
         FROM lsa_leads
        WHERE customer_id = ANY($4::text[])
          AND date >= $3::timestamp AND date < $1::timestamp
        GROUP BY 1`,
      end, len, count, true
    ),
    bucketed(
      ghl,
      `SELECT ${IDX("event_time")} AS idx, COUNT(*)::int AS v, COUNT(*)::int AS n
         FROM ghl_calls_all_subaccounts
        WHERE location_id = ANY($4::text[])
          AND event_time >= $3::timestamp AND event_time < $1::timestamp
        GROUP BY 1`,
      end, len, count, true
    ),
    bucketed(
      fb,
      `SELECT ${IDX("date")} AS idx, COALESCE(SUM(spend), 0) AS v, COUNT(*)::int AS n
         FROM fb_ads
        WHERE account_id = ANY($4::text[])
          AND date >= $3::date AND date < $1::date
        GROUP BY 1`,
      end, len, count, true
    ),
    bucketed(
      gads,
      `SELECT ${IDX("date")} AS idx, COALESCE(SUM(cost), 0) AS v, COUNT(*)::int AS n
         FROM google_ads
        WHERE customer_id = ANY($4::text[])
          AND date >= $3::date AND date < $1::date
        GROUP BY 1`,
      end, len, count, true
    ),
    bucketed(
      idc,
      `SELECT ${IDX("date")} AS idx, COALESCE(SUM(sessions), 0)::bigint AS v, COUNT(*)::int AS n
         FROM ga_sessions_by_channel
        WHERE id_client = ANY($4::int[])
          AND date >= $3::date AND date < $1::date
        GROUP BY 1`,
      end, len, count, false
    ),
    // One GSC pass, three series.
    (async () => {
      const start = shiftDays(end, -len * count);
      const rows = await magnetQuery<AnyRow>(
        `SELECT ${IDX("date")} AS idx,
                COALESCE(SUM(clicks), 0)::bigint AS clicks,
                COALESCE(SUM(impressions), 0)::bigint AS impressions,
                CASE WHEN SUM(impressions) > 0
                     THEN SUM(position * impressions)::float / SUM(impressions)
                     ELSE NULL END AS position,
                COUNT(*)::int AS n
           FROM gsc_by_date
          WHERE id_client = ANY($4::int[])
            AND date >= $3::date AND date < $1::date
          GROUP BY 1`,
        [end, len, start, idc]
      );
      const pick = (k: string) => rows.map((r) => ({ idx: r.idx, v: r[k], n: r.n }));
      return {
        clicks: toSeries(pick("clicks"), count, false),
        impressions: toSeries(pick("impressions"), count, false),
        position: toSeries(pick("position"), count, false),
      };
    })(),
    magnetQuery<AnyRow>(
      `SELECT to_char(max(date), 'YYYY-MM-DD') AS latest FROM gsc_by_date WHERE id_client = $1`,
      [client.id]
    ),
    (async () => {
      if (!gbpEnd || gbpLive.length === 0) return null;
      const start = shiftDays(gbpEnd, -len * count);
      const rows = await magnetQuery<AnyRow>(
        `SELECT ${IDX("date")} AS idx,
                COALESCE(SUM(COALESCE(call_clicks,0) + COALESCE(website_clicks,0)
                           + COALESCE(direction_requests,0)), 0) AS actions,
                COALESCE(SUM(COALESCE(impressions_desktop_maps,0) + COALESCE(impressions_desktop_search,0)
                           + COALESCE(impressions_mobile_maps,0) + COALESCE(impressions_mobile_search,0)), 0) AS views,
                COUNT(*)::int AS n
           FROM gbp_daily_metrics
          WHERE location_id = ANY($4::text[])
            AND date >= $3::date AND date < $1::date
          GROUP BY 1`,
        [gbpEnd, len, start, gbpLive]
      );
      const pick = (k: string) => rows.map((r) => ({ idx: r.idx, v: r[k], n: r.n }));
      return {
        actions: toSeries(pick("actions"), count, false),
        views: toSeries(pick("views"), count, false),
      };
    })(),
  ]);

  const empty: TrendSeries = Array.from({ length: count }, () => null);
  return {
    buckets: buildBuckets(end, len, count),
    gbpBuckets: gbpEnd && gbp ? buildBuckets(gbpEnd, len, count) : null,
    series: {
      leads: addSeries(forms, lsaLeads),
      calls,
      profileActions: gbp?.actions ?? empty,
      profileViews: gbp?.views ?? empty,
      gscClicks: gsc.clicks,
      gscImpressions: gsc.impressions,
      position: gsc.position,
      sessions,
      spend: addSeries(fbSpend, gadsSpend),
    },
    gscDataThrough: gscLatest[0]?.latest ? String(gscLatest[0].latest) : null,
    gbpDataThrough,
  };
}
