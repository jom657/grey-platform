import { magnetQuery } from "@/lib/magnet/db";
import { gscSection } from "@/lib/magnet/detailed-queries";
import {
  findStaleLocations,
  gbpGlobalLatestDate,
  gbpLatestDates,
  gbpLocationIdsOf,
  gbpTotalsByLocation,
} from "@/lib/magnet/gbp-queries";
import { readSnapshot } from "@/lib/analytics-snapshots";
import type { RankTrackerData } from "@/lib/dataforseo/rank-tracker";
import type { MagnetClient } from "@/lib/magnet/types";
import prisma from "@/lib/prisma";
import { mapFacts } from "./map-facts";
import { monthWindow } from "./month";
import type { MonthFacts, Pair } from "./types";

/**
 * One calendar month's numbers for a client, from the magnet DB (read-only).
 * A block is null when its source isn't linked or has no rows in either month.
 */

type AnyRow = Record<string, unknown>;
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const pair = (current: number, prior: number): Pair => ({ current, prior });
const has = (v: string | null | undefined) => !!v && v.trim().length > 0;
const DAY_MS = 86_400_000;
const lastDay = (excl: string) =>
  new Date(Date.parse(`${excl}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

async function websiteFacts(client: MagnetClient, month: string): Promise<MonthFacts["website"]> {
  if (!has(client.ga_id)) return null;
  const w = monthWindow(month);
  const params = [client.id, w.currentStart, w.currentEnd, w.priorStart];
  const [sessions, users] = await Promise.all([
    magnetQuery<AnyRow>(
      `SELECT COALESCE(SUM(sessions) FILTER (WHERE date >= $2::date), 0) AS all_cur,
              COALESCE(SUM(sessions) FILTER (WHERE date < $2::date), 0) AS all_pri,
              COALESCE(SUM(sessions) FILTER (WHERE date >= $2::date AND channel = 'Organic Search'), 0) AS org_cur,
              COALESCE(SUM(sessions) FILTER (WHERE date < $2::date AND channel = 'Organic Search'), 0) AS org_pri,
              COUNT(*)::int AS n
         FROM ga_sessions_by_channel
        WHERE id_client = $1 AND date >= $4::date AND date < $3::date`,
      params
    ),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(SUM(total_users) FILTER (WHERE date >= $2::date), 0) AS u_cur,
              COALESCE(SUM(total_users) FILTER (WHERE date < $2::date), 0) AS u_pri,
              COALESCE(SUM(new_users) FILTER (WHERE date >= $2::date), 0) AS n_cur,
              COALESCE(SUM(new_users) FILTER (WHERE date < $2::date), 0) AS n_pri,
              COUNT(*)::int AS n
         FROM ga_key_metrics
        WHERE id_client = $1 AND date >= $4::date AND date < $3::date`,
      params
    ),
  ]);
  const s = sessions[0] ?? {};
  const u = users[0] ?? {};
  if (num(s.n) === 0 && num(u.n) === 0) return null;

  const allCur = num(s.all_cur);
  const orgCur = num(s.org_cur);
  const uCur = num(u.u_cur), uPri = num(u.u_pri), nCur = num(u.n_cur), nPri = num(u.n_pri);
  return {
    organicSessions: pair(orgCur, num(s.org_pri)),
    allSessions: pair(allCur, num(s.all_pri)),
    users: pair(uCur, uPri),
    newUsers: pair(nCur, nPri),
    returningUsers: pair(Math.max(0, uCur - nCur), Math.max(0, uPri - nPri)),
    organicShare: allCur > 0 ? Number(((orgCur / allCur) * 100).toFixed(1)) : null,
  };
}

async function searchAndKeywordFacts(
  client: MagnetClient,
  month: string
): Promise<Pick<MonthFacts, "search" | "keywords">> {
  if (!has(client.website)) return { search: null, keywords: null };
  const gsc = await gscSection([client.id], monthWindow(month), client);
  const cur = gsc.summary;
  const pri = gsc.priorSummary;
  const any = cur.impressions + cur.clicks + (pri?.impressions ?? 0) + (pri?.clicks ?? 0) > 0;

  const search: MonthFacts["search"] = any
    ? {
        clicks: pair(cur.clicks, pri?.clicks ?? 0),
        impressions: pair(cur.impressions, pri?.impressions ?? 0),
        ctr: {
          current: cur.impressions > 0 ? Number((cur.ctr * 100).toFixed(2)) : null,
          prior: pri && pri.impressions > 0 ? Number((pri.ctr * 100).toFixed(2)) : null,
        },
        position: {
          current: cur.impressions > 0 ? Number(cur.avgPosition.toFixed(1)) : null,
          prior: pri && pri.impressions > 0 ? Number(pri.avgPosition.toFixed(1)) : null,
        },
      }
    : null;

  const mv = gsc.keywordMovement;
  let keywords: MonthFacts["keywords"] = null;
  if (mv) {
    const snap = await readSnapshot<RankTrackerData>(client.id, "rank-tracker");
    const rows = snap?.payload.rows ?? [];
    keywords = {
      improved: mv.counts.improved,
      declined: mv.counts.declined,
      started: mv.counts.gained,
      stopped: mv.counts.lost,
      positionsGained: mv.counts.positionsGained,
      positionsLost: mv.counts.positionsLost,
      localPackToday: rows.length
        ? { inPack: rows.filter((r) => r.inLocalPack).length, tracked: rows.length }
        : null,
    };
  }
  return { search, keywords };
}

async function gbpFacts(client: MagnetClient, month: string): Promise<MonthFacts["gbp"]> {
  const ids = gbpLocationIdsOf(client);
  if (ids.length === 0) return null;
  const [latest, globalLatest] = await Promise.all([gbpLatestDates(ids), gbpGlobalLatestDate()]);
  const stale = findStaleLocations(latest, globalLatest ?? undefined);
  const live = ids.filter((id) => latest.has(id) && !stale.has(id));
  if (live.length === 0) return null;

  const w = monthWindow(month);
  const [cur, pri, firstRows] = await Promise.all([
    gbpTotalsByLocation(live, w.currentStart, w.currentEnd),
    gbpTotalsByLocation(live, w.priorStart, w.priorEnd),
    magnetQuery<AnyRow>(
      // Latest-starting location decides: every location must cover the prior month.
      `SELECT to_char(max(f), 'YYYY-MM-DD') AS first
         FROM (SELECT min(date) AS f FROM gbp_daily_metrics
                WHERE location_id = ANY($1::text[]) GROUP BY location_id) x`,
      [live]
    ),
  ]);
  if (cur.size === 0 && pri.size === 0) return null;
  // The loader backfills a limited history: when it starts after the prior
  // month's first day, that month is incomplete and isn't compared.
  const first = firstRows[0]?.first ? String(firstRows[0].first) : null;
  const priorComplete = !!first && first <= w.priorStart;
  const sum = (m: typeof cur, k: "calls" | "directions" | "websiteClicks" | "views") =>
    live.reduce((s, id) => s + (m.get(id)?.[k] ?? 0), 0);
  const gp = (k: "calls" | "directions" | "websiteClicks" | "views"): Pair => ({
    current: sum(cur, k),
    prior: priorComplete ? sum(pri, k) : null,
  });

  let newest: string | null = null;
  for (const id of live) {
    const d = latest.get(id)!;
    if (!newest || d > newest) newest = d;
  }
  const monthEnd = lastDay(w.currentEnd);
  return {
    calls: gp("calls"),
    directions: gp("directions"),
    websiteClicks: gp("websiteClicks"),
    views: gp("views"),
    dataThrough: newest && newest < monthEnd ? newest : null,
  };
}

export async function buildMonthFacts(client: MagnetClient, month: string): Promise<MonthFacts> {
  const [website, sk, gbp, maps] = await Promise.all([
    websiteFacts(client, month),
    searchAndKeywordFacts(client, month),
    gbpFacts(client, month),
    // Map facts are optional: a failed lookup (or tables not migrated yet) never fails the month.
    prisma.clientAccount
      .findUnique({ where: { magnetClientId: client.id }, select: { id: true } })
      .then((account) => mapFacts(account?.id ?? null, month))
      .catch(() => null),
  ]);
  // The grid's month-over-month numbers replace today's single Local Pack snapshot.
  const keywords = maps && sk.keywords ? { ...sk.keywords, localPackToday: null } : sk.keywords;
  return {
    month,
    businessName: client.business_name ?? client.client_name ?? `Client ${client.id}`,
    website,
    search: sk.search,
    keywords,
    gbp,
    maps,
  };
}
