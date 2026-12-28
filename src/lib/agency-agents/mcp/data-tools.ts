import { z } from 'zod'
import { tenantDb } from '@/lib/tenant/db'
import { loadPortalStoreClients, toPortalKpis, withoutHighLevel } from '@/lib/portal/analytics'
import { platformLinks, readKpis, readSearchAndProfile, readTrends, storeAccessFor, withStore } from '@/lib/analytics-store/read'
import { resolveWindow } from '@/lib/analytics/window'
import { getPortalMapGrids } from '@/lib/portal/map-grids'
import { agencyHasMapGrids } from '@/lib/map-grids/feature'
import { agencyHasTasks } from '@/lib/agency-tasks/feature'
import { listAgencyTasks } from '@/lib/agency-tasks/tasks'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { runSees } from '@/lib/agency-agents/visibility'
import { err, ok, type AgentToolServer } from './tool-kit'
import { parseDateRange } from './live-kit'

const MAX_QUERIES = 25
const MAX_TASKS = 100
const MAX_PAST = 50
const MAX_CUSTOM_DAYS = 400
const NOT_CONNECTED = "Analytics isn't connected for this client yet."
const TEMP_UNAVAILABLE = "Analytics couldn't be read right now. Try again later."

const clientId = z.string().min(1).max(64)

export function registerAgentDataTools(server: AgentToolServer, ctx: RunContext): void {
  const { token } = ctx
  const agencyId = token.agencyId

  server.tool(
    'get_client_analytics',
    "Returns a client's stored analytics: KPIs and trends over a window (7d, 30d or month to date). Returns state 'unavailable' with a reason when analytics isn't connected.",
    {
      clientAccountId: clientId,
      window: z.enum(['7d', '30d', 'mtd']).default('30d').describe('Last 7 days, last 30 days (the default) or this month so far'),
      startDate: z.string().optional().describe('YYYY-MM-DD; use with endDate instead of window'),
      endDate: z.string().optional().describe('YYYY-MM-DD, not in the future; at most 400 days after startDate'),
    },
    async ({ clientAccountId, window, startDate, endDate }) => {
      const scope = await assertClientInScope(ctx, clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      const win = window ?? '30d'
      let custom: { start: string; end: string } | null = null
      if (startDate !== undefined || endDate !== undefined) {
        if (!startDate || !endDate) return err('Give both startDate and endDate, or neither.')
        const parsed = parseDateRange(startDate, endDate, { maxDays: MAX_CUSTOM_DAYS })
        if ('error' in parsed) return err(parsed.error)
        custom = { start: parsed.startDate, end: parsed.endDate }
      }
      const clients = await loadPortalStoreClients(agencyId, { clientId: scope.id })
      const client = clients?.find((c) => c.id === scope.id)
      if (!client) return ok({ state: 'unavailable', reason: NOT_CONNECTED })
      const readable = withoutHighLevel(client)
      // A source the client hasn't connected is never queried and never reads as 0.
      if (readable.sources.length === 0) return ok({ state: 'unavailable', reason: NOT_CONNECTED })
      try {
        const range = custom ? resolveWindow('custom', new Date(), custom) : resolveWindow(win)
        const { kpis, trends } = await withStore(storeAccessFor([client], { team: false }), async (q) => {
          const [kpis, trends] = await Promise.all([readKpis(q, [readable], range), readTrends(q, readable, range)])
          return { kpis, trends }
        })
        // Output shape: { state: 'ok', window, kpis, trends }. kpis are portal cells (numbers, or
        // 'not_connected' | 'not_available' | 'no_recent_data'); trends.series only has linked metrics.
        const l = platformLinks(readable)
        const linked: Record<string, boolean> = {
          leads: l.lsa,
          calls: false,
          profileActions: l.gbp,
          profileViews: l.gbp,
          gscClicks: l.gsc,
          gscImpressions: l.gsc,
          position: l.gsc,
          sessions: l.ga,
          spend: l.fb || l.googleAds,
        }
        const series = Object.fromEntries(
          Object.entries((trends?.series ?? {}) as Record<string, unknown>).filter(([k]) => linked[k]),
        )
        return ok({ state: 'ok', ...(custom ? { window: 'custom', startDate: custom.start, endDate: custom.end } : { window: win }), kpis: toPortalKpis(kpis, [readable]), trends: { ...trends, series } })
      } catch {
        return ok({ state: 'unavailable', reason: TEMP_UNAVAILABLE })
      }
    },
  )

  server.tool(
    'get_rankings',
    "Returns a client's stored rankings: map rank grid results (when the agency has them) and Search Console top queries with position. Never a live paid rank check.",
    { clientAccountId: clientId },
    async ({ clientAccountId }) => {
      const scope = await assertClientInScope(ctx, clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      const grids = await getPortalMapGrids(agencyId, scope.id)
      const mapGrids = grids && grids.length === 0 && !(await agencyHasMapGrids(agencyId)) ? ('not_enabled' as const) : (grids ?? [])

      let searchConsole: { query: string; position: number; clicks: number; impressions: number }[] = []
      const clients = await loadPortalStoreClients(agencyId, { clientId: scope.id })
      const client = clients?.find((c) => c.id === scope.id)
      if (client) {
        try {
          const readable = withoutHighLevel(client)
          const res = await withStore(storeAccessFor([client], { team: false }), (q) =>
            readSearchAndProfile(q, readable, resolveWindow('30d')),
          )
          searchConsole = (res.gsc?.topQueries ?? []).slice(0, MAX_QUERIES).map((r) => ({
            query: r.query,
            position: r.position,
            clicks: r.clicks,
            impressions: r.impressions,
          }))
        } catch {
          searchConsole = []
        }
      }
      return ok({ mapGrids, searchConsole })
    },
  )

  server.tool(
    'list_tasks',
    "Lists a client's open tasks (optionally including recently finished ones) from the agency's task board.",
    { clientAccountId: clientId, includeDone: z.boolean().optional() },
    async ({ clientAccountId, includeDone }) => {
      const scope = await assertClientInScope(ctx, clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      if (!(await agencyHasTasks(agencyId))) return err('Tasks are off for this agency.')
      const rows = await listAgencyTasks(agencyId, { clientAccountId: scope.id, includeDone })
      return ok({
        tasks: rows.slice(0, MAX_TASKS).map((t) => ({
          id: t.id,
          title: t.title,
          dueDate: t.dueDate,
          column: t.columnName,
          isDone: t.isDone,
          priority: t.priority,
        })),
      })
    },
  )

  server.tool(
    'list_past_work',
    "Lists a client's earlier agent deliverables (titles only) and published blog posts, so new work doesn't repeat old topics.",
    { clientAccountId: clientId },
    async ({ clientAccountId }) => {
      const scope = await assertClientInScope(ctx, clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      const db = tenantDb(agencyId)
      const [deliverables, posts] = await Promise.all([
        db.agentDeliverable.findMany({
          where: { clientAccountId: scope.id, ...runSees(token.access) },
          orderBy: { createdAt: 'desc' },
          take: MAX_PAST,
          select: { id: true, kind: true, title: true, agentKey: true, createdAt: true },
        }),
        db.blogPost.findMany({
          where: { clientAccountId: scope.id, status: 'PUBLISHED' },
          orderBy: { publishedAt: 'desc' },
          take: MAX_PAST,
          select: { title: true, wpUrl: true, publishedAt: true },
        }),
      ])
      return ok({
        deliverables: deliverables.map((d) => ({ id: d.id, kind: d.kind, title: d.title, agentKey: d.agentKey, createdAt: d.createdAt })),
        publishedPosts: posts.map((p) => ({ title: p.title, url: p.wpUrl, publishedAt: p.publishedAt })),
      })
    },
  )
}
