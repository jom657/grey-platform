// Search Console scope for SEO Fixes on the analytics store. Reads
// analytics_api.gsc_query_page_day for one client's active GSC sources.
// Does not require tool:analytics (SEO Fixes doesn't depend on that feature),
// so it doesn't use loadStoreClients.
import prisma from "@/lib/prisma";
import { withReader } from "@/lib/analytics-store/db";
import { fetchPageMetrics, type PageMetrics } from "./gsc";

export type GscScope = { clientKey: number; sourceIds: number[] };

/** Structural: both `prisma` and `tenantDb(agencyId)` fit. */
export type GscScopeDb = { clientAccount: { findFirst(args: unknown): Promise<unknown> } };

type ScopeRow = {
  analyticsKey: number | null;
  dataSources: { ids: { analyticsKey: number; service: string; active: boolean; releasedAt: Date | null }[] }[];
};

export async function loadGscScope(clientAccountId: string, db: GscScopeDb = prisma as unknown as GscScopeDb): Promise<GscScope | null> {
  const row = (await db.clientAccount.findFirst({
    where: { id: clientAccountId },
    select: {
      analyticsKey: true,
      dataSources: {
        select: { ids: { select: { analyticsKey: true, service: true, active: true, releasedAt: true } } },
      },
    },
  })) as ScopeRow | null;
  if (!row || row.analyticsKey == null) return null;
  const sourceIds = row.dataSources
    .flatMap((d) => d.ids)
    .filter((i) => i.service === "GOOGLE_GSC" && i.active && !i.releasedAt)
    .map((i) => i.analyticsKey);
  if (sourceIds.length === 0) return null;
  return { clientKey: row.analyticsKey, sourceIds };
}

/** $1 = clientKey, $2 = sourceIds (int[]); caller params start at $3. */
export async function gscQuery<T>(scope: GscScope, sql: string, params: unknown[]): Promise<T[]> {
  return withReader(async (q) => (await q.query(sql, [scope.clientKey, scope.sourceIds, ...params])).rows as T[]);
}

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
