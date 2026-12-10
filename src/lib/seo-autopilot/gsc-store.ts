// Search Console scope for SEO Fixes on the analytics store. Reads
// analytics_api.gsc_query_page_day for one client's active GSC sources.
// Does not require tool:analytics (SEO Fixes doesn't depend on that feature),
// so it doesn't use loadStoreClients.
import prisma from "@/lib/prisma";
import { withTenantRead } from "@/lib/analytics-store/db";
import { getAgencyAnalytics } from "@/lib/platform/agency-info";

/** One client's store scope. agencyKey = Agency.analyticsKey (the tenant login's RLS context). */
export type GscScope = { agencyKey: number; clientKey: number; sourceIds: number[] };

/** Structural: both `prisma` and `tenantDb(agencyId)` fit. */
export type GscScopeDb = { clientAccount: { findFirst(args: unknown): Promise<unknown> } };

type ScopeRow = {
  agencyId: string;
  analyticsKey: number | null;
  dataSources: { ids: { analyticsKey: number; service: string; active: boolean; releasedAt: Date | null }[] }[];
};

/**
 * The client's GSC scope, or null when the client is hidden by `db`, has no store key, or has no
 * linked Search Console. The client is read through `db` (tenantDb in the portal); the agency's
 * analytics key comes separately, as in loadPortalStoreClients.
 */
export async function loadGscScope(clientAccountId: string, db: GscScopeDb = prisma as unknown as GscScopeDb): Promise<GscScope | null> {
  const row = (await db.clientAccount.findFirst({
    where: { id: clientAccountId },
    select: {
      agencyId: true,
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
  const agency = await getAgencyAnalytics(row.agencyId);
  if (agency?.analyticsKey == null) return null;
  return { agencyKey: agency.analyticsKey, clientKey: row.analyticsKey, sourceIds };
}

/**
 * Runs on the tenant login for the client's agency (RLS backstop), for team and portal reads alike:
 * every SEO / Content read covers one client. $1 = clientKey, $2 = sourceIds (int[]); caller params start at $3.
 */
export async function gscQuery<T>(scope: GscScope, sql: string, params: unknown[]): Promise<T[]> {
  return withTenantRead(scope.agencyKey, async (q) => (await q.query(sql, [scope.clientKey, scope.sourceIds, ...params])).rows as T[]);
}
