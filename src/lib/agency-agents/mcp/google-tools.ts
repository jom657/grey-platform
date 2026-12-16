import { z } from 'zod'
import {
  categoryServiceTypes,
  fullLocationName,
  getLocationAttributes,
  getLocationProfile,
  listClientLocations,
  listLocalPosts,
  listMedia,
  listRecentReviews,
} from '@/lib/gbp/api'
import { serviceTypesOf } from '@/lib/gbp/profile-patch'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { FetchHttpError } from '@/lib/analytics-store/fetch/types'
import { GSC_LIVE_DIMENSIONS, gscLiveQuery, type GscDimension, type GscLiveRow } from '@/lib/analytics-store/fetch/gsc'
import { ga4LiveReport, type Ga4LiveResult } from '@/lib/analytics-store/fetch/ga4'
import { resolveFetchLogin } from '@/lib/analytics-store/fetch/login'
import { MAX_INLINE_CHARS, err, fileResult, fitRows, ok, toCsv, type AgentToolServer } from './tool-kit'
import { clientSources, loginRefusal, parseDateRange, pickSource } from './live-kit'

const clientId = z.string().min(1).max(64)
const SECTION_FAILED = "This part couldn't be read right now."
const COMMENT_MAX = 2000
const PHOTO_CAP = 500
const SERVICE_TYPES_MAX = 200
const POSTS_CUT_NOTE = 'More posts exist than fit in this result. Ask again with a smaller postsLimit, or with include set to the sections you need (leave out reviews and posts).'
const SERVICE_TYPES_CUT_NOTE = 'More service types exist than are shown. Ask again with include set to ["profile"] (no reviews or posts) to see more of them, or check specific category ids one at a time.'
const SERVICES_CUT_NOTE = 'More services exist than are shown. Ask again with include set to ["profile"] to see as many as fit.'
const ATTRIBUTES_CUT_NOTE = 'More attributes exist than are shown.'
const LOCATIONS_CUT_NOTE = 'This client has more locations than are listed. Pass locationId to read one.'
const GBP_TOO_BIG = 'This Business Profile is too large to return in one result. Ask again for one section at a time with include (for example ["profile"]) and a smaller reviewsLimit or postsLimit.'
const REVIEWS_CUT_NOTE = 'More reviews exist than fit in this result. Ask again with a smaller reviewsLimit to see the newest ones in full.'

const GSC_MAX_DAYS = 486
const GSC_EXPORT_ROWS = 25_000
const GSC_CUT_NOTE = 'More rows exist than fit in this result. Ask again from nextStartRow to see them.'
const GSC_FILTER_DIMENSIONS = GSC_LIVE_DIMENSIONS.filter((d): d is Exclude<GscDimension, 'date'> => d !== 'date')

const GA4_MAX_DAYS = 548
const GA4_EXPORT_ROWS = 10_000
const GA4_CUT_NOTE = 'More rows exist than fit in this result. Ask again from nextOffset to see them.'
const ga4Name = z.string().regex(/^[A-Za-z][A-Za-z0-9_:]{0,99}$/)

const cut = (s: string) => (s.length > COMMENT_MAX ? s.slice(0, COMMENT_MAX) : s)

export function registerAgentGoogleTools(server: AgentToolServer, ctx: RunContext): void {
  const agencyId = ctx.token.agencyId

  server.tool(
    'gbp_read',
    "Reads a client's live Google Business Profile: profile (categories and their ids, hours, attributes, description, services and the service types its categories allow), recent reviews and replies, recent posts and their status, and the photo count.",
    {
      clientAccountId: clientId,
      locationId: z.string().min(1).max(64).optional().describe('Which location, when the client has several'),
      include: z.array(z.enum(['profile', 'reviews', 'posts', 'photos'])).min(1).optional().describe('Which parts to read; all when left out'),
      reviewsLimit: z.number().int().min(1).max(50).optional().describe('How many reviews'),
      postsLimit: z.number().int().min(1).max(20).optional().describe('How many posts'),
    },
    async ({ clientAccountId, locationId, include, reviewsLimit, postsLimit }) => {
      const scope = await assertClientInScope(ctx, clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      const clientId = scope.id

      const sources = await clientSources(agencyId, clientId, 'GOOGLE_GBP')
      const picked = pickSource(sources, 'GOOGLE_GBP', locationId)
      if ('error' in picked) return err(picked.error)
      const id = picked.externalId

      // A login error from any call fails the whole tool; any other error fails only its section.
      let refusal: string | null = null
      const section = async <T>(read: () => Promise<T>): Promise<T | { error: string }> => {
        try {
          return await read()
        } catch (e) {
          const text = loginRefusal('GOOGLE_GBP', e)
          if (text) {
            refusal ??= text
            return { error: SECTION_FAILED }
          }
          console.error('[agent-mcp] gbp_read section failed:', e instanceof Error ? e.message : e)
          return { error: SECTION_FAILED }
        }
      }

      let locationName: string | null
      let titles = new Map<string, string>()
      try {
        locationName = await fullLocationName(clientId, id)
        if (sources.length > 1 || locationName) {
          const all = await listClientLocations(clientId)
          titles = new Map(all.map((l) => [l.name.split('/locations/')[1] ?? l.name, l.title]))
        }
      } catch (e) {
        const text = loginRefusal('GOOGLE_GBP', e)
        if (text) return err(text)
        throw e
      }
      if (!locationName) return err("The connected login can't see this Business Profile.")

      const want = new Set(include ?? ['profile', 'reviews', 'posts', 'photos'])
      const [profile, reviews, posts, photos] = await Promise.all([
        want.has('profile')
          ? section(async () => {
              const [p, attributes] = await Promise.all([getLocationProfile(clientId, id), getLocationAttributes(clientId, id)])
              const categoryIds = [p.primaryCategoryId, ...(p.additionalCategoryIds ?? [])].filter((c): c is string => !!c)
              const types = categoryIds.length
                ? await section(() => categoryServiceTypes(clientId, categoryIds, p.regionCode, p.languageCode))
                : null
              const { serviceTypes: allTypes, serviceTypeNames } = types && 'serviceTypes' in types ? types : serviceTypesOf([])
              const services = (p.services ?? []).map((x) => (x.kind === 'structured' ? { ...x, name: serviceTypeNames[x.serviceTypeId] ?? null } : x))
              return {
                ...p,
                categoryIds: { primary: p.primaryCategoryId ?? null, additional: p.additionalCategoryIds ?? [] },
                services,
                attributes,
                serviceTypes: allTypes.slice(0, SERVICE_TYPES_MAX),
                ...(allTypes.length > SERVICE_TYPES_MAX ? { serviceTypesTruncated: SERVICE_TYPES_CUT_NOTE } : {}),
              }
            })
          : undefined,
        want.has('reviews')
          ? section(async () => {
              const r = await listRecentReviews(clientId, locationName, reviewsLimit ?? 20)
              return {
                averageRating: r.averageRating,
                totalReviewCount: r.totalReviewCount,
                items: r.reviews.map((x) => ({
                  reviewId: x.reviewId,
                  reviewer: x.reviewer,
                  starRating: x.starRating,
                  comment: cut(x.comment),
                  createTime: x.createTime,
                  reply: x.reply ? { comment: cut(x.reply.comment), updateTime: x.reply.updateTime } : null,
                })),
              }
            })
          : undefined,
        want.has('posts') ? section(() => listLocalPosts(clientId, locationName, postsLimit ?? 10)) : undefined,
        want.has('photos')
          ? section(async () => {
              const media = await listMedia(locationName, clientId)
              return { count: media.length, capped: media.length >= PHOTO_CAP }
            })
          : undefined,
      ])
      if (refusal) return err(refusal)

      const title = titles.get(id) ?? (profile && 'title' in profile ? profile.title : '(untitled)')

      // Keep the whole result inside MAX_INLINE_CHARS. Cut in this order: reviews (newest kept), then posts
      // (newest kept), then service types, each with a marker that says how to get the rest.
      const rv = reviews && 'items' in reviews ? reviews : null
      const postList = Array.isArray(posts) ? posts : null
      const types = profile && 'serviceTypes' in profile ? profile.serviceTypes : null
      type Cuts = { reviews: number; posts: number; types: number; services: number; attributes: number; locations: number }
      const services = profile && 'services' in profile && Array.isArray(profile.services) ? profile.services : null
      const attrs = profile && 'attributes' in profile && Array.isArray(profile.attributes) ? profile.attributes : null
      const locs = sources.length > 1 ? sources.map((s) => ({ id: s.externalId, title: titles.get(s.externalId) ?? '(untitled)' })) : null
      const build = (n: Cuts) => ({
        location: { id, title },
        ...(locs
          ? {
              locations: locs.slice(0, n.locations),
              ...(n.locations < locs.length ? { locationsTruncated: LOCATIONS_CUT_NOTE } : {}),
            }
          : {}),
        ...(profile
          ? {
              profile: {
                ...profile,
                ...(types && n.types < types.length ? { serviceTypes: types.slice(0, n.types), serviceTypesTruncated: SERVICE_TYPES_CUT_NOTE } : {}),
                ...(services && n.services < services.length ? { services: services.slice(0, n.services), servicesTruncated: SERVICES_CUT_NOTE } : {}),
                ...(attrs && n.attributes < attrs.length ? { attributes: attrs.slice(0, n.attributes), attributesTruncated: ATTRIBUTES_CUT_NOTE } : {}),
              },
            }
          : {}),
        ...(reviews
          ? {
              reviews:
                rv && n.reviews < rv.items.length
                  ? { ...rv, items: rv.items.slice(0, n.reviews), truncated: REVIEWS_CUT_NOTE }
                  : reviews,
            }
          : {}),
        ...(posts
          ? { posts: postList && n.posts < postList.length ? { items: postList.slice(0, n.posts), truncated: POSTS_CUT_NOTE } : posts }
          : {}),
        ...(photos ? { photos } : {}),
      })
      const full: Cuts = {
        reviews: rv?.items.length ?? 0,
        posts: postList?.length ?? 0,
        types: types?.length ?? 0,
        services: services?.length ?? 0,
        attributes: attrs?.length ?? 0,
        locations: locs?.length ?? 0,
      }
      const fitsAt = (n: Cuts) => JSON.stringify(build(n), null, 2).length <= MAX_INLINE_CHARS
      let n = full
      if (!fitsAt(n) && rv) {
        n = { ...n, reviews: fitRows(rv.items, (items) => build({ ...n, reviews: items.length })).kept.length }
      }
      if (!fitsAt(n) && postList) {
        const base = n
        n = { ...n, posts: fitRows(postList, (items) => build({ ...base, posts: items.length })).kept.length }
      }
      if (!fitsAt(n) && types) {
        const base = n
        n = { ...n, types: fitRows(types, (items) => build({ ...base, types: items.length })).kept.length }
      }
      for (const k of ['services', 'attributes', 'locations'] as const) {
        const rows: unknown[] | null = k === 'services' ? services : k === 'attributes' ? attrs : locs
        if (fitsAt(n) || !rows) continue
        const base = n
        n = { ...n, [k]: fitRows(rows, (items) => build({ ...base, [k]: items.length })).kept.length }
      }
      if (!fitsAt(n)) return err(GBP_TOO_BIG)
      return ok(build(n))
    },
  )

  server.tool(
    'gsc_query',
    'Live Search Console data for a client: queries, pages, countries, devices or dates over a date range, with filters. Up to 250 rows inline (page with startRow), or exportCsv for up to 25,000 rows saved to ./in/ as CSV.',
    {
      clientAccountId: clientId,
      siteUrl: z.string().min(1).max(300).optional().describe('Which Search Console property, when the client has several'),
      startDate: z.string().describe('First day, YYYY-MM-DD'),
      endDate: z.string().describe('Last day, YYYY-MM-DD; not in the future'),
      dimensions: z.array(z.enum(GSC_LIVE_DIMENSIONS)).max(4).optional().describe('What to group the rows by'),
      filters: z
        .array(
          z.object({
            dimension: z.enum(GSC_FILTER_DIMENSIONS as [Exclude<GscDimension, 'date'>, ...Exclude<GscDimension, 'date'>[]]),
            operator: z.enum(['contains', 'equals', 'notContains', 'notEquals', 'includingRegex', 'excludingRegex']),
            expression: z.string().min(1).max(500),
          }),
        )
        .max(5)
        .optional()
        .describe('Only rows that match: dimension, operator and expression'),
      searchType: z.enum(['web', 'image', 'video', 'news', 'discover', 'googleNews']).optional().describe('Kind of search result; web when left out'),
      dataState: z.enum(['final', 'all']).optional().describe('final (the default) or all, which adds the newest, unfinished days'),
      rowLimit: z.number().int().min(1).max(250).optional().describe('How many rows'),
      startRow: z.number().int().min(0).max(100_000).optional().describe('Rows to skip, for the next page'),
      exportCsv: z.boolean().optional(),
    },
    async (args) => {
      const scope = await assertClientInScope(ctx, args.clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      const clientId = scope.id

      const range = parseDateRange(args.startDate, args.endDate, { maxDays: GSC_MAX_DAYS })
      if ('error' in range) return err(range.error)

      const sources = await clientSources(agencyId, clientId, 'GOOGLE_GSC')
      const picked = pickSource(sources, 'GOOGLE_GSC', args.siteUrl)
      if ('error' in picked) return err(picked.error)

      const dimensions = args.dimensions?.length ? args.dimensions : (['query'] as GscDimension[])
      const rowLimit = args.rowLimit ?? 100
      const startRow = args.startRow ?? 0
      const exporting = args.exportCsv === true

      let rows: GscLiveRow[]
      try {
        const login = await resolveFetchLogin(picked)
        rows = await gscLiveQuery(picked, login, {
          ...range,
          dimensions,
          filters: args.filters ?? [],
          searchType: args.searchType ?? 'web',
          dataState: args.dataState ?? 'final',
          rowLimit: exporting ? GSC_EXPORT_ROWS : rowLimit,
          startRow,
        })
      } catch (e) {
        const text = loginRefusal('GOOGLE_GSC', e)
        if (text) return err(text)
        if (e instanceof FetchHttpError && e.status === 400) {
          return err(e.reason ? `Search Console rejected the query: ${e.reason.slice(0, 200)}` : 'Search Console rejected the query. Check the dimensions, filters and dates.')
        }
        throw e
      }

      const site = picked.externalId
      if (exporting) {
        const name = `search-console-${range.startDate}-to-${range.endDate}.csv`
        const headers = [...dimensions, 'clicks', 'impressions', 'ctr', 'position']
        const toCells = (r: GscLiveRow) => [...dimensions.map((d) => r[d] ?? ''), r.clicks, r.impressions, r.ctr, r.position]
        const csv = toCsv(headers, rows.map(toCells))
        const more = rows.length >= GSC_EXPORT_ROWS
        const nextStartRow = more ? startRow + rows.length : null
        return fileResult(
          `Search Console: ${rows.length} rows for ${site}, ${range.startDate} to ${range.endDate}. Saved as CSV in ./in/.` +
            (more ? ` More rows may exist; ask again with startRow ${nextStartRow} for the rest.` : ''),
          [{ name, mimeType: 'text/csv', bytes: Buffer.from(csv, 'utf8') }],
          { site, rows: rows.length, nextStartRow, file: name, preview: rows.slice(0, 10) },
        )
      }

      const build = (kept: GscLiveRow[], next: number | null, marker: boolean) => ({
        site,
        startDate: range.startDate,
        endDate: range.endDate,
        dimensions,
        rows: kept,
        nextStartRow: next,
        ...(marker ? { truncated: GSC_CUT_NOTE } : {}),
      })
      const { kept, cut: wasCut } = fitRows(rows, (k) => build(k, startRow + k.length, true))
      const next = wasCut || rows.length >= rowLimit ? startRow + kept.length : null
      return ok(build(kept, next, wasCut))
    },
  )

  server.tool(
    'ga4_report',
    'Live Google Analytics 4 report for a client: any GA4 metrics and dimensions over a date range, with one optional filter. Up to 250 rows inline (page with offset), or exportCsv for up to 10,000 rows saved to ./in/ as CSV.',
    {
      clientAccountId: clientId,
      propertyId: z.string().min(1).max(64).optional().describe('Which Analytics property, when the client has several'),
      startDate: z.string().describe('First day, YYYY-MM-DD'),
      endDate: z.string().describe('Last day, YYYY-MM-DD; not in the future'),
      metrics: z.array(ga4Name).min(1).max(10).describe('GA4 metric names, e.g. sessions'),
      dimensions: z.array(ga4Name).max(9).default([]).describe('GA4 dimension names, e.g. pagePath'),
      filter: z
        .object({
          dimension: ga4Name,
          matchType: z.enum(['EXACT', 'CONTAINS', 'BEGINS_WITH', 'ENDS_WITH', 'FULL_REGEXP']),
          value: z.string().min(1).max(500),
        })
        .optional()
        .describe('Only rows where one dimension matches a value'),
      orderBy: z.object({ field: ga4Name, desc: z.boolean() }).optional().describe('The metric or dimension to sort by, and whether highest first'),
      limit: z.number().int().min(1).max(250).default(100).describe('How many rows; 100 when left out'),
      offset: z.number().int().min(0).max(100_000).default(0).describe('Rows to skip, for the next page'),
      exportCsv: z.boolean().optional(),
    },
    async (args) => {
      const scope = await assertClientInScope(ctx, args.clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      const clientId = scope.id

      const dimensions = args.dimensions ?? []
      const metrics = args.metrics
      if (args.orderBy && ![...metrics, ...dimensions].includes(args.orderBy.field)) {
        return err('orderBy must name one of the requested metrics or dimensions.')
      }
      const range = parseDateRange(args.startDate, args.endDate, { maxDays: GA4_MAX_DAYS })
      if ('error' in range) return err(range.error)

      const sources = await clientSources(agencyId, clientId, 'GOOGLE_GA')
      const picked = pickSource(sources, 'GOOGLE_GA', args.propertyId)
      if ('error' in picked) return err(picked.error)

      const limit = args.limit ?? 100
      const offset = args.offset ?? 0
      const exporting = args.exportCsv === true

      let report: Ga4LiveResult
      try {
        const login = await resolveFetchLogin(picked)
        report = await ga4LiveReport(picked, login, {
          ...range,
          metrics,
          dimensions,
          filter: args.filter,
          orderBy: args.orderBy,
          limit: exporting ? GA4_EXPORT_ROWS : limit,
          offset,
        })
      } catch (e) {
        const text = loginRefusal('GOOGLE_GA', e)
        if (text) return err(text)
        if (e instanceof FetchHttpError && e.status === 400) {
          return err(e.reason ? `Google Analytics rejected the report: ${e.reason.slice(0, 200)}` : 'Google Analytics rejected the report. Check the metric and dimension names.')
        }
        throw e
      }

      const property = picked.externalId
      const { rows, rowCount } = report
      const flags = { sampled: report.sampled, thresholded: report.thresholded }
      if (exporting) {
        const name = `google-analytics-${range.startDate}-to-${range.endDate}.csv`
        const columns = [...dimensions, ...metrics]
        const csv = toCsv(columns, rows.map((r) => columns.map((c) => r[c] ?? '')))
        const more = offset + rows.length < rowCount
        return fileResult(
          `Google Analytics: ${rows.length} rows for property ${property}, ${range.startDate} to ${range.endDate}. Saved as CSV in ./in/.` +
            (more ? ` More rows exist (${rowCount} in total); ask again with offset ${offset + rows.length} for the rest.` : ''),
          [{ name, mimeType: 'text/csv', bytes: Buffer.from(csv, 'utf8') }],
          { property, rows: rows.length, rowCount, nextOffset: more ? offset + rows.length : null, file: name, ...flags, preview: rows.slice(0, 10) },
        )
      }

      const build = (kept: Ga4LiveResult['rows'], marker: boolean) => {
        const end = offset + kept.length
        return {
          property,
          startDate: range.startDate,
          endDate: range.endDate,
          dimensions,
          metrics,
          rows: kept,
          rowCount,
          nextOffset: end < rowCount ? end : null,
          ...flags,
          ...(marker ? { truncated: GA4_CUT_NOTE } : {}),
        }
      }
      const { kept, cut: wasCut } = fitRows(rows, (k) => build(k, true))
      return ok(build(kept, wasCut))
    },
  )
}
