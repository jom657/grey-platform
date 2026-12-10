// The page metrics stored on a fix when it is marked done (team and portal Mark done).
import prisma from "@/lib/prisma";
import { loadGscScope, type GscScopeDb } from "./gsc-store";
import { fetchPageMetrics, type PageMetrics } from "./gsc";

const DAY = 86_400_000;

/**
 * The 28-day page metrics (ending now) stored when a fix is marked done. Undefined when the client
 * has no linked Search Console. A store read error propagates; the caller decides (Mark done ignores it).
 */
export async function seoFixBaseline(
  fix: { clientAccountId: string; pageUrl: string; type: string; query: string | null },
  db: GscScopeDb = prisma as unknown as GscScopeDb,
  now = new Date(),
): Promise<PageMetrics | undefined> {
  const scope = await loadGscScope(fix.clientAccountId, db);
  if (!scope) return undefined;
  return fetchPageMetrics(scope, fix.pageUrl, new Date(now.getTime() - 28 * DAY), now, fix.type === "TITLE_META" ? fix.query : null);
}
