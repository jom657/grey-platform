// The social post executor (W3 Task 9): a post to the client's own connected channels, now or at a
// scheduled time, optionally with an image saved to the client's Drive. It never writes
// ClientSocialPost or calls a channel itself: the post goes through createClientSocialPostWith →
// publishClientSocialPost (src/lib/blog/social-posts.ts), the one write path the portal shares, and
// every channel send keeps its own OUTBOUND_MODE guard. Preflight refuses first, so a refused send
// makes no row. Approving again after FAILED or PARTIAL reuses the post and posts only the channels
// that haven't gone out; an edit is refused once any channel posted (D11). A client with a linked
// HighLevel location posts through HighLevel's Social Planner instead (Task 10): one HighLevel post is
// made at most, it can't be cancelled from the card, and a location without the planner scopes fails
// with "Reconnect HighLevel..." and never falls back to the platform's channels.
import type { SocialChannel } from '@prisma/client'
import type { TenantDb } from '@/lib/tenant/db'
import { outboundAllowed } from '@/lib/platform/outbound'
import { getConnector } from '@/lib/blog/channels'
import { listSocialAccounts, pickAccounts } from '@/lib/crm/social-planner'
import {
  ALREADY_HANDLED,
  HIGHLEVEL_RECONNECT,
  SOCIAL_CHANNEL_LABELS,
  cancelClientSocialPostWith,
  channelList,
  createClientSocialPostWith,
  parseSocialResults,
  publishClientSocialPost,
  resolveSocialRoute,
} from '@/lib/blog/social-posts'
import { POST_IMAGE_TOO_LARGE_MESSAGE, PostImageError, savePostImage } from '@/lib/platform/post-images'
import { loadRunFile } from '@/lib/agency-agents/run-files'
import { AGENT_SOCIAL_CHANNELS } from '../kinds'
import type { LiveTarget } from '../preview'
import { isAhead, postLiveAt, type ActionCtx, type ActionExecutor, type ExecResult } from './types'

export const SOCIAL_OFF = 'Posting to social channels is off right now.'
export const SOCIAL_POST_FAILED = 'Posting to social channels failed. Try again.'
export const SOCIAL_IMAGE_TOO_LARGE = POST_IMAGE_TOO_LARGE_MESSAGE
/** Same text as run.ts NOT_CANCELLABLE (not imported: run.ts imports the executor registry). */
const NOT_CANCELLABLE = "There's no schedule to cancel."
/** Statuses a discard leaves alone: the post went out or may have (cancel refuses them). */
const OUT_STATUSES: readonly string[] = ['PUBLISHED', 'PUBLISHING', 'PARTIAL', 'SCHEDULED']

const notConnected = (channel: SocialChannel) => `${SOCIAL_CHANNEL_LABELS[channel]} isn't connected for this client. Edit the channels or connect it.`
const notConnectedInHighLevel = (channels: SocialChannel[]) =>
  `${channelList(channels)} isn't connected in HighLevel for this client. Edit the channels or connect it.`
const imageMissing = (name: string) => `The image ${name} wasn't saved from the run.`
const raw = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e))

/** The payload's channel keys as stored channels, in the payload's order. */
function payloadChannels(ctx: ActionCtx<'social_post'>): SocialChannel[] {
  return ctx.payload.channels.map((c) => AGENT_SOCIAL_CHANNELS[c])
}

function readPost(db: TenantDb, postId: string) {
  return db.clientSocialPost.findFirst({ where: { id: postId }, select: { status: true, via: true, results: true } })
}

const sentChannels = (results: unknown): Set<SocialChannel> =>
  new Set(parseSocialResults(results).filter((r) => r.status === 'PUBLISHED').map((r) => r.channel))

/** Channels the post already published (an earlier attempt's target), so they aren't checked or sent again. */
async function publishedChannels(db: TenantDb, postId: string | null): Promise<Set<SocialChannel>> {
  return postId ? sentChannels((await readPost(db, postId))?.results) : new Set()
}

/** Statuses in which a post may be out. HighLevel owns a post it has scheduled and reports no result back. */
const LIVE_STATUSES: Record<NonNullable<LiveTarget['via']>, readonly string[]> = {
  PLATFORM: ['PUBLISHED', 'PARTIAL', 'PUBLISHING'],
  HIGHLEVEL: ['SCHEDULED', 'PUBLISHED'],
}

/** The payload's channel keys for stored channels. */
const channelKeys = (sent: Set<SocialChannel>): string[] =>
  Object.entries(AGENT_SOCIAL_CHANNELS).filter(([, channel]) => sent.has(channel)).map(([key]) => key)

type ImageResult = { ok: true; driveFileId: string | null } | { ok: false; result: ExecResult }

/** The payload's run image saved to the client's Drive (`<actionId>-<name>.jpg`), or null when the post has none. */
async function postImage(ctx: ActionCtx<'social_post'>): Promise<ImageResult> {
  const name = ctx.payload.imageFile
  if (!name) return { ok: true, driveFileId: null }
  const file = await loadRunFile(ctx.db, { chatId: ctx.proposal.chatId, messageId: ctx.proposal.messageId }, name)
  if (!file) return { ok: false, result: { ok: false, error: imageMissing(name) } }
  if (file.kind !== 'stored') return { ok: false, result: { ok: false, error: SOCIAL_IMAGE_TOO_LARGE } }
  try {
    const saved = await savePostImage(
      ctx.proposal.clientAccountId,
      { name: file.name, mimeType: file.mimeType, data: file.data },
      'Social images',
      ctx.proposal.id,
    )
    return { ok: true, driveFileId: saved.driveFileId }
  } catch (e) {
    if (e instanceof PostImageError) return { ok: false, result: { ok: false, error: e.message } }
    return { ok: false, result: { ok: false, error: SOCIAL_POST_FAILED, detail: raw(e) } }
  }
}

export const socialPostExecutor: ActionExecutor<'social_post'> = {
  async preflight(ctx) {
    const clientId = ctx.proposal.clientAccountId
    // Scheduled posts too: nothing queues up to fire at switch-over.
    const route = await resolveSocialRoute(ctx.db, clientId)
    const done = await publishedChannels(ctx.db, ctx.proposal.targetId)
    if (route.via === 'HIGHLEVEL') {
      // A client with HighLevel never falls back to the platform's channels.
      if (done.size > 0 && ctx.proposal.targetId) {
        const post = await readPost(ctx.db, ctx.proposal.targetId)
        if (post?.via === 'HIGHLEVEL') return null // already sent to HighLevel: approving again makes no second post
      }
      if (!route.canPost) return { error: HIGHLEVEL_RECONNECT }
      if (!outboundAllowed('crm', route.locationId)) return { error: SOCIAL_OFF }
      try {
        const { missing } = pickAccounts(await listSocialAccounts(route.locationId), payloadChannels(ctx))
        if (missing.length > 0) return { error: notConnectedInHighLevel(missing) }
      } catch (e) {
        return { error: SOCIAL_POST_FAILED, detail: raw(e) }
      }
      return null
    }
    if (!outboundAllowed('social', clientId)) return { error: SOCIAL_OFF }
    for (const channel of payloadChannels(ctx)) {
      if (done.has(channel)) continue
      const connector = getConnector(channel)
      if (!connector || !(await connector.isConnected(clientId))) return { error: notConnected(channel) }
    }
    return null
  },

  async execute(ctx) {
    const channels = payloadChannels(ctx)
    let postId = ctx.proposal.targetId
    if (!postId) {
      const img = await postImage(ctx)
      if (!img.ok) return img.result
      const route = await resolveSocialRoute(ctx.db, ctx.proposal.clientAccountId)
      const created = await createClientSocialPostWith(
        ctx.db,
        ctx.proposal.clientAccountId,
        {
          via: route.via,
          text: ctx.payload.text,
          link: ctx.payload.link ?? null,
          channels,
          imageDriveFileId: img.driveFileId,
          scheduledFor: ctx.payload.scheduledFor ? new Date(ctx.payload.scheduledFor) : null,
          source: 'agent',
        },
        ctx.userId,
      )
      if (!created.ok) return { ok: false, error: SOCIAL_POST_FAILED, detail: created.error }
      postId = created.postId
      await ctx.saveTarget(postId)
    }

    const res = await publishClientSocialPost(ctx.db, postId, ctx.now)
    const via = (await readPost(ctx.db, postId))?.via
    if (res.ok && via === 'HIGHLEVEL') {
      if (res.status === 'PUBLISHED') return { ok: true, note: 'Sent to HighLevel Social Planner.' }
      const post = await ctx.db.clientSocialPost.findFirst({ where: { id: postId }, select: { scheduledFor: true } })
      const at = post?.scheduledFor ?? (ctx.payload.scheduledFor ? new Date(ctx.payload.scheduledFor) : null)
      return { ok: true, note: at ? `Scheduled in HighLevel Social Planner for ${new Date(at).toISOString()}.` : 'Scheduled in HighLevel Social Planner.' }
    }
    if (res.ok && res.status === 'SCHEDULED') {
      const post = await ctx.db.clientSocialPost.findFirst({ where: { id: postId }, select: { scheduledFor: true } })
      const at = post?.scheduledFor ?? (ctx.payload.scheduledFor ? new Date(ctx.payload.scheduledFor) : null)
      return { ok: true, note: at ? `Scheduled for ${new Date(at).toISOString()}.` : null }
    }
    if (res.ok) return { ok: true, note: `Posted to ${channelList(channels)}.` }
    // A fixed text (outcome or refusal) for staff; raw provider text only in detail (team).
    if (res.error === ALREADY_HANDLED || res.error === 'Not found') return { ok: false, error: SOCIAL_POST_FAILED, detail: res.detail ?? res.error }
    return { ok: false, error: res.error, ...(res.detail ? { detail: res.detail } : {}) }
  },

  /**
   * Takes the left-over post out (QUEUED, FAILED or SCHEDULED). Already cancelled or gone is fine. A
   * post with a channel already out (PARTIAL) is kept as it is, so it stays on record. A post that went out or may have (PUBLISHED, PUBLISHING: in flight, a crash mid-post or an
   * unclear HighLevel create; a HighLevel SCHEDULED post is HighLevel's now) is kept: nothing to take back.
   */
  async discardTarget(ctx) {
    if ((await publishedChannels(ctx.db, ctx.targetId)).size > 0) return 'kept'
    const res = await cancelClientSocialPostWith(ctx.db, ctx.targetId)
    if (res.ok) return
    const post = await readPost(ctx.db, ctx.targetId)
    if (!post || post.status === 'CANCELLED') return
    if (OUT_STATUSES.includes(post.status)) return 'kept'
    throw new Error(`Social post ${ctx.targetId} wasn't cancelled (${post.status}): ${res.error}`)
  },

  async isCancellable(db, targetId) {
    const post = await readPost(db, targetId)
    return post?.status === 'SCHEDULED' && post.via === 'PLATFORM'
  },

  async cancelScheduled(ctx) {
    const res = await cancelClientSocialPostWith(ctx.db, ctx.targetId)
    return res.ok ? { ok: true } : { ok: false, error: NOT_CANCELLABLE, detail: res.error }
  },

  async hasPublishedParts(db, targetId) {
    return (await publishedChannels(db, targetId)).size > 0
  },

  live: {
    async at(ctx, targetId) {
      if (!targetId) return null
      return postLiveAt(await ctx.db.clientSocialPost.findFirst({ where: { id: targetId }, select: { scheduledFor: true } }), ctx.now)
    },
    async holds(db, targetIds, now) {
      const posts = await db.clientSocialPost.findMany({
        where: { id: { in: targetIds } },
        select: { id: true, via: true, status: true, results: true, scheduledFor: true, imageDriveFileId: true },
      })
      return new Map(
        posts.flatMap((p) => {
          const via = p.via as NonNullable<LiveTarget['via']>
          const sent = sentChannels(p.results)
          if (!LIVE_STATUSES[via]?.includes(p.status) || isAhead(p.scheduledFor, now) || sent.size === 0) return []
          // Nothing changes a social post's text or image once it is made, so the rest is as proposed.
          return [[p.id, { channels: channelKeys(sent), via, runImage: p.imageDriveFileId !== null }] as const]
        }),
      )
    },
  },
}
