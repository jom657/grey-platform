import { z } from 'zod'
import { isDataForSeoConfigured } from '@/lib/dataforseo/client'
import { KEYWORD_VOLUME_EST_USD, relatedKeywords, relatedKeywordsEstimate, searchVolume, type KeywordRow } from '@/lib/dataforseo/keywords'
import { matchClient, mapsSerp, organicSerp, serpEstimate, type SerpItem } from '@/lib/dataforseo/serp-check'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { reserveDataSpend, settleDataSpend } from '@/lib/agency-agents/data-spend'
import { tenantDb } from '@/lib/tenant/db'
import { err, fileResult, fitRows, ok, toCsv, type AgentToolServer } from './tool-kit'

export const KEYWORD_DATA_OFF = "Keyword data isn't available right now."
export const KEYWORD_DATA_FAILED = "Keyword data couldn't be fetched right now. Try again later."

export const LOCATION_NOT_RECOGNISED = "That location wasn't recognised; use the form City,Region,Country, e.g. Austin,Texas,United States"
export const IDEAS_LOCATION_NOT_RECOGNISED = 'Keyword ideas need a country, e.g. United States.'
const LOCATION_FORMAT = 'locationName must be exactly "City,Region,Country", for example "Austin,Texas,United States" (default United States).'
const isLocationRejection = (e: unknown): boolean => e instanceof Error && /location_(name|coordinate|code)/i.test(e.message)

const clientId = z.string().min(1).max(64)
const CALL_TIMEOUT_MS = 60_000
const KEYWORD_TTL_MS = 24 * 60 * 60 * 1000
const SERP_TTL_MS = 60 * 60 * 1000
const CACHE_MAX = 500
const IDEAS_FETCH = 100
const KEYWORDS_CUT_NOTE = 'More keywords exist than fit in this result. The full list is in the CSV file.'
const SERP_CUT_NOTE = 'More results exist than fit in this result.'

type CacheEntry = { at: number; ttl: number; value: unknown }
const g = globalThis as unknown as { agentKeywordCache?: Map<string, CacheEntry> }
const cache = (): Map<string, CacheEntry> => (g.agentKeywordCache ??= new Map())

export function resetKeywordCacheForTests(): void {
  g.agentKeywordCache = undefined
}

function cacheGet<T>(key: string): T | null {
  const hit = cache().get(key)
  if (!hit) return null
  if (Date.now() - hit.at > hit.ttl) {
    cache().delete(key)
    return null
  }
  return hit.value as T
}

function cachePut(key: string, ttl: number, value: unknown): void {
  const c = cache()
  c.delete(key)
  c.set(key, { at: Date.now(), ttl, value })
  while (c.size > CACHE_MAX) {
    const oldest = c.keys().next().value
    if (oldest === undefined) break
    c.delete(oldest)
  }
}

const isTimeout = (e: unknown): boolean => e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')

/**
 * Reserve, call, settle. A refused reservation or a provider error returns a readable text for
 * the agent, never the provider's message. A provider error refunds the reservation; a timeout
 * keeps it (the provider may still have charged). Settling happens only after a reserve succeeded.
 */
async function paidCall<T extends { costUsd: number | null }>(
  { agencyId, access }: RunContext['token'],
  estimate: number,
  call: (signal: AbortSignal) => Promise<T>,
  label: string,
  locationHint: string = LOCATION_NOT_RECOGNISED,
): Promise<{ value: T } | { error: string }> {
  const reserved = await reserveDataSpend(agencyId, access, estimate)
  if (!reserved.ok) return { error: reserved.error }
  const settle = async (actual: number) => {
    try {
      await settleDataSpend(agencyId, access, estimate, actual, reserved.month)
    } catch (e) {
      console.error(`[agent-mcp] ${label} settle failed:`, e instanceof Error ? e.message : e)
    }
  }
  let value: T
  try {
    value = await call(AbortSignal.timeout(CALL_TIMEOUT_MS))
  } catch (e) {
    console.error(`[agent-mcp] ${label} failed:`, e instanceof Error ? e.message : e)
    await settle(isTimeout(e) ? estimate : 0)
    return { error: isLocationRejection(e) ? locationHint : KEYWORD_DATA_FAILED }
  }
  await settle(value.costUsd ?? estimate)
  return { value }
}

const normKeyword = (k: string) => k.trim().toLowerCase()

export function registerAgentKeywordTools(server: AgentToolServer, ctx: RunContext): void {
  const agencyId = ctx.token.agencyId

  server.tool(
    'keyword_data',
    'Keyword search volume, CPC, competition and 12-month trend for up to 50 keywords (mode volume), or up to 100 related keyword ideas for one seed (mode ideas), for a location. Mode volume takes locationName as "City,Region,Country" (for example "Austin,Texas,United States"); mode ideas takes a country only (for example "United States"). The default is United States. With exportCsv, or when the list is long, the full list is saved to ./in/ as CSV. Paid data with a monthly limit per agency, so ask for what you need once.',
    {
      clientAccountId: clientId,
      mode: z.enum(['volume', 'ideas']),
      keywords: z.array(z.string().trim().min(1).max(80)).min(1).max(50).optional(),
      seed: z.string().trim().min(1).max(80).optional(),
      locationName: z.string().max(120).optional(),
      languageCode: z.string().regex(/^[a-z]{2}$/).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      exportCsv: z.boolean().optional(),
    },
    async (args) => {
      const scope = await assertClientInScope(ctx, args.clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)

      const { mode } = args
      if (mode === 'volume' && !args.keywords?.length) return err('mode volume needs keywords.')
      if (mode === 'ideas' && !args.seed) return err('mode ideas needs a seed.')
      if (!isDataForSeoConfigured()) return err(KEYWORD_DATA_OFF)

      const locationName = args.locationName?.trim() || 'United States'
      const languageCode = args.languageCode ?? 'en'
      const limit = args.limit ?? 50
      const keywords = [...new Set((args.keywords ?? []).map(normKeyword).filter(Boolean))].sort()
      const seed = normKeyword(args.seed ?? '')
      // The key leaves out exportCsv and limit: the cache holds the full row set, so CSV after inline is paid once.
      const key = `${agencyId}|keyword_data|${JSON.stringify(mode === 'volume' ? { mode, keywords, locationName, languageCode } : { mode, seed, locationName, languageCode })}`

      let rows = cacheGet<KeywordRow[]>(key)
      const cached = rows !== null
      if (rows === null) {
        const paid =
          mode === 'volume'
            ? await paidCall(ctx.token, KEYWORD_VOLUME_EST_USD, (signal) => searchVolume({ keywords, locationName, languageCode, signal }), 'keyword_data')
            : await paidCall(ctx.token, relatedKeywordsEstimate(IDEAS_FETCH), (signal) => relatedKeywords({ seed, locationName, languageCode, limit: IDEAS_FETCH, signal }), 'keyword_data', IDEAS_LOCATION_NOT_RECOGNISED)
        if ('error' in paid) return err(paid.error)
        rows = paid.value.rows
        cachePut(key, KEYWORD_TTL_MS, rows)
      }

      const all = mode === 'ideas' ? rows.slice(0, limit) : rows
      const build = (kept: KeywordRow[], marker: boolean) => ({
        mode,
        locationName,
        languageCode,
        keywords: kept,
        cached,
        ...(marker ? { truncated: KEYWORDS_CUT_NOTE } : {}),
      })
      const { kept, cut } = args.exportCsv === true ? { kept: all, cut: false } : fitRows(all, (k) => build(k, true))
      if (args.exportCsv === true || cut) {
        const name = `keyword-data-${mode}.csv`
        const headers = ['keyword', 'searchVolume', 'cpc', 'competition', 'competitionLevel', 'monthly']
        const csv = toCsv(
          headers,
          all.map((r) => [r.keyword, r.searchVolume, r.cpc, r.competition, r.competitionLevel, r.monthly.map((m) => `${m.month}:${m.volume ?? ''}`).join(' ')]),
        )
        return fileResult(
          `Keyword data (${mode}): ${all.length} keywords for ${locationName}. Saved as CSV in ./in/.`,
          [{ name, mimeType: 'text/csv', bytes: Buffer.from(csv, 'utf8') }],
          { mode, locationName, languageCode, count: all.length, file: name, cached, preview: all.slice(0, 10) },
        )
      }
      return ok(build(kept, false))
    },
  )

  server.tool(
    'serp_check',
    'Live Google results for one keyword: organic (with local pack) or Maps, at a location or a point. ' + LOCATION_FORMAT + ' Shows where this client ranks and the top results. Paid data with a monthly limit per agency.',
    {
      clientAccountId: clientId,
      keyword: z.string().trim().min(1).max(80),
      type: z.enum(['organic', 'maps']).optional(),
      locationName: z.string().max(120).optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
      device: z.enum(['desktop', 'mobile']).optional(),
      depth: z.number().int().min(10).max(100).optional(),
      languageCode: z.string().regex(/^[a-z]{2}$/).optional(),
    },
    async (args) => {
      const scope = await assertClientInScope(ctx, args.clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)

      const type = args.type ?? 'organic'
      if ((args.lat === undefined) !== (args.lng === undefined)) return err('lat and lng go together: give both or neither.')
      if (args.lat !== undefined && type !== 'maps') return err('A point (lat and lng) only works with type maps.')
      if (!isDataForSeoConfigured()) return err(KEYWORD_DATA_OFF)

      const keyword = args.keyword.trim()
      const device = args.device ?? (type === 'maps' ? 'mobile' : 'desktop')
      const depth = args.depth ?? 20
      const languageCode = args.languageCode ?? 'en'
      const coordinate = args.lat !== undefined && args.lng !== undefined ? { lat: args.lat, lng: args.lng } : undefined
      const locationName = args.locationName?.trim() || 'United States'
      const location = coordinate ? `${coordinate.lat},${coordinate.lng}` : locationName
      const key = `${agencyId}|serp_check|${JSON.stringify({ clientAccountId: scope.id, keyword: keyword.toLowerCase(), type, location, device, depth, languageCode })}`

      type SerpCached = { items: SerpItem[]; client: SerpItem | null; checkedAt: string }
      let entry = cacheGet<SerpCached>(key)
      const cached = entry !== null
      if (entry === null) {
        const clientRow = await tenantDb(agencyId).clientAccount.findFirst({
          where: { id: scope.id },
          select: { website: true, businessName: true },
        })
        const paid = await paidCall(
          ctx.token,
          serpEstimate(depth),
          (signal) =>
            type === 'maps'
              ? mapsSerp({ keyword, ...(coordinate ? { coordinate } : { locationName }), languageCode, device, depth, signal })
              : organicSerp({ keyword, locationName, languageCode, device, depth, signal }),
          'serp_check',
        )
        if ('error' in paid) return err(paid.error)
        const items = paid.value.items.slice(0, depth)
        entry = {
          items,
          client: clientRow ? matchClient(items, { website: clientRow.website ?? null, businessName: clientRow.businessName }) : null,
          checkedAt: new Date().toISOString(),
        }
        cachePut(key, SERP_TTL_MS, entry)
      }

      const { client, checkedAt } = entry
      const build = (results: SerpItem[], marker: boolean) => ({
        keyword,
        type,
        location,
        device,
        checkedAt,
        client: client ? { position: client.position, title: client.title, url: client.url } : null,
        results,
        cached,
        ...(marker ? { truncated: SERP_CUT_NOTE } : {}),
      })
      const { kept, cut } = fitRows(entry.items, (r) => build(r, true))
      return ok(build(kept, cut))
    },
  )
}
