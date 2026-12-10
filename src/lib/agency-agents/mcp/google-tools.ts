import { z } from 'zod'
import {
  fullLocationName,
  getLocationAttributes,
  getLocationProfile,
  listClientLocations,
  listLocalPosts,
  listMedia,
  listRecentReviews,
} from '@/lib/gbp/api'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { err, fitRows, ok, type AgentToolServer } from './tool-kit'
import { clientSources, loginRefusal, pickSource } from './live-kit'

const clientId = z.string().min(1).max(64)
const SECTION_FAILED = "This part couldn't be read right now."
const COMMENT_MAX = 2000
const PHOTO_CAP = 500
const REVIEWS_CUT_NOTE = 'More reviews exist than fit in this result. Ask again with a smaller reviewsLimit to see the newest ones in full.'

const cut = (s: string) => (s.length > COMMENT_MAX ? s.slice(0, COMMENT_MAX) : s)

export function registerAgentGoogleTools(server: AgentToolServer, ctx: RunContext): void {
  const agencyId = ctx.token.agencyId

  server.tool(
    'gbp_read',
    "Reads a client's live Google Business Profile: profile (categories, hours, attributes, description), recent reviews and replies, recent posts and their status, and the photo count.",
    {
      clientAccountId: clientId,
      locationId: z.string().min(1).max(64).optional(),
      include: z.array(z.enum(['profile', 'reviews', 'posts', 'photos'])).min(1).optional(),
      reviewsLimit: z.number().int().min(1).max(50).optional(),
      postsLimit: z.number().int().min(1).max(20).optional(),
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
              return { ...p, attributes }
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
      const build = (rv: typeof reviews, marker: boolean) => ({
        location: { id, title },
        ...(sources.length > 1
          ? { locations: sources.map((s) => ({ id: s.externalId, title: titles.get(s.externalId) ?? '(untitled)' })) }
          : {}),
        ...(profile ? { profile } : {}),
        ...(rv ? { reviews: marker && 'items' in rv ? { ...rv, truncated: REVIEWS_CUT_NOTE } : rv } : {}),
        ...(posts ? { posts } : {}),
        ...(photos ? { photos } : {}),
      })
      // Keep the whole result inside MAX_INLINE_CHARS: cut the newest-first review list, with a marker.
      if (reviews && 'items' in reviews) {
        const { kept, cut } = fitRows(reviews.items, (items) => build({ ...reviews, items }, true))
        return ok(build({ ...reviews, items: kept }, cut))
      }
      return ok(build(reviews, false))
    },
  )
}
