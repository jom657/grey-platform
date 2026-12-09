// The one-client highlight cards on /analytics: Before vs after (Search Console clicks per
// calendar month) and Keyword rankings (weekly position buckets). Stored data only, through the
// caller's store access (team or the agency's tenant login). Each part fails on its own: null.
import { withoutHighLevel } from "@/lib/portal/analytics";
import { readGscDailyClicks, readWeeklyQueryPositions, withStore, type ReadAccess, type StoreClient } from "@/lib/analytics-store/read";
import { buildRankings, type Rankings } from "@/lib/reports/sections";
import { MAX_LOOKBACK_MONTHS, firstFullMonth, historyWindow, lastMonths, shiftMonth } from "@/lib/reports/months";
import type { WindowRange } from "@/lib/analytics/types";

export type ClientHighlights = {
  beforeAfter: { fromMonth: string; from: number; toMonth: string; to: number } | null;
  rankings: Rankings | null;
};

const DAY_MS = 86_400_000;
/** Search Console data lands a few days late; the ranking weeks end before that gap. */
const GSC_LAG_DAYS = 3;
const RANKING_WEEKS = 4;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function rankingWindow(now: Date): WindowRange {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const end = today - GSC_LAG_DAYS * DAY_MS;
  const days = RANKING_WEEKS * 7;
  const start = end - days * DAY_MS;
  return { currentStart: isoDay(start), currentEnd: isoDay(end), priorStart: isoDay(start - days * DAY_MS), priorEnd: isoDay(start), days };
}

async function part<T>(name: string, fn: () => Promise<T | null>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[highlights] ${name} failed:`, err instanceof Error ? err.message : "error");
    return null;
  }
}

export async function readClientHighlights(store: StoreClient, access: ReadAccess, now: Date = new Date()): Promise<ClientHighlights> {
  const readable = withoutHighLevel(store);
  if (!readable.sources.some((s) => s.kind === "GOOGLE_GSC")) return { beforeAfter: null, rankings: null };

  const [beforeAfter, rankings] = await Promise.all([
    part("before/after", async () => {
      const latest = lastMonths(now)[0];
      const win = historyWindow(shiftMonth(latest, -MAX_LOOKBACK_MONTHS), latest);
      // Daily clicks only: the full Search Console section would also total every query and page
      // over the 19 months and the 19 before them, which kept this card loading for a long time.
      const daily = await withStore(access, (q) => readGscDailyClicks(q, readable, win.currentStart, win.currentEnd));
      const first = firstFullMonth(daily);
      const to = daily.filter((d) => d.date.startsWith(latest)).reduce((sum, d) => sum + d.clicks, 0);
      if (!first || first.month >= latest || to <= 0) return null;
      return { fromMonth: first.month, from: first.clicks, toMonth: latest, to };
    }),
    part("rankings", async () => {
      const r = await withStore(access, (q) => readWeeklyQueryPositions(q, readable, rankingWindow(now)));
      return buildRankings(r.tracked, r.rows, RANKING_WEEKS);
    }),
  ]);
  return { beforeAfter, rankings };
}
