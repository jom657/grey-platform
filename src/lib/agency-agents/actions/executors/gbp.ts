// Business Profile executors (W3 Task 8): a post (now or scheduled, optionally with an image saved to
// the client's Drive) and a review reply. They never write GbpPost / GbpReviewRecord or call Google
// themselves: posts go through createGbpPostFromPayloadWith → approveGbpPostWith (post-actions.ts),
// replies through postGbpReplyWith (reply-actions.ts), so the GBP tool page and the agent share one
// write path and the send layer's OUTBOUND_MODE guard. Preflight refuses first, so a refused send
// makes no row. Errors are fixed public texts; raw text goes to `detail` (team only).
import type { TenantDb } from '@/lib/tenant/db'
import { outboundAllowed } from '@/lib/platform/outbound'
import { isGbpConfigured } from '@/lib/gbp/oauth'
import { getClientGbpLocationNames } from '@/lib/gbp/linkage'
import { NO_GBP_LOCATION, approveGbpPostWith, createGbpPostFromPayloadWith, discardGbpPostWith } from '@/lib/gbp/post-actions'
import { postGbpReplyWith } from '@/lib/gbp/reply-actions'
import { GBP_LOCATION_GONE as LOCATION_GONE, pickGbpLocationName } from '@/lib/gbp/location-pick'
import { POST_IMAGE_TOO_LARGE_MESSAGE, PostImageError, savePostImage } from '@/lib/platform/post-images'
import { loadRunFile } from '@/lib/agency-agents/run-files'
import { isAhead, postLiveAt, type ActionCtx, type ActionExecutor, type ExecResult, type PreflightResult } from './types'

export const GBP_CONNECT = 'Connect Business Profile for this agency first.'
export const GBP_NO_LOCATION = NO_GBP_LOCATION
export const GBP_LOCATION_GONE = LOCATION_GONE
export const GBP_POST_OFF = 'Posting to Business Profile is off right now.'
export const GBP_REPLY_OFF = 'Replying on Business Profile is off right now.'
export const GBP_POST_FAILED = 'Posting to Business Profile failed. Try again.'
export const GBP_REPLY_FAILED = 'Posting the reply failed. Try again.'
export const REVIEW_UNAVAILABLE = "That review isn't available."
export const REVIEW_HAS_REPLY = 'This review already has a reply.'
export const IMAGE_TOO_LARGE = POST_IMAGE_TOO_LARGE_MESSAGE
export const POSTED_NOTE = 'Posted to Business Profile.'
export const REPLY_NOTE = 'Reply posted.'
/** Same text as run.ts NOT_CANCELLABLE (not imported: run.ts imports the executor registry). */
const NOT_CANCELLABLE = "There's no schedule to cancel."
const POST_IMAGE_FOLDER = 'Business Profile images'

const imageMissing = (name: string) => `The image ${name} wasn't saved from the run.`
const scheduledNote = (at: Date) => `Scheduled for ${at.toISOString()}.`
const raw = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e))

/**
 * The Business Profile checks every GBP kind runs before anything is made (preflight D4): a working
 * login for the client (its own → its agency's → grey; a BROKEN one fails), a location, and
 * OUTBOUND_MODE for that location. `locationName` may be a loader, so the location is looked up only
 * once the login check has passed; no location gives `noLocationText`.
 */
export async function gbpPreflight(
  clientAccountId: string,
  locationName: string | null | (() => Promise<string | null>),
  offText: string,
  noLocationText: string = GBP_NO_LOCATION,
): Promise<PreflightResult> {
  if (!(await isGbpConfigured({ clientAccountId }))) return { error: GBP_CONNECT }
  const location = typeof locationName === 'function' ? await locationName() : locationName
  if (!location) return { error: noLocationText }
  if (!outboundAllowed('gbp', location)) return { error: offText }
  return null
}

async function readPost(db: TenantDb, postId: string): Promise<{ status: string; scheduledFor: Date | null } | null> {
  return db.gbpPost.findFirst({ where: { id: postId }, select: { status: true, scheduledFor: true } })
}

type ImageResult = { ok: true; image: { driveFileId: string; publicUrl: string } | null } | { ok: false; result: ExecResult }

/** The payload's run image saved to the client's Drive, or null when the post has none. */
async function postImage(ctx: ActionCtx<'gbp_post'>): Promise<ImageResult> {
  const name = ctx.payload.imageFile
  if (!name) return { ok: true, image: null }
  const file = await loadRunFile(ctx.db, { chatId: ctx.proposal.chatId, messageId: ctx.proposal.messageId }, name)
  if (!file) return { ok: false, result: { ok: false, error: imageMissing(name) } }
  if (file.kind !== 'stored') return { ok: false, result: { ok: false, error: IMAGE_TOO_LARGE } }
  try {
    const image = await savePostImage(
      ctx.proposal.clientAccountId,
      { name: file.name, mimeType: file.mimeType, data: file.data },
      POST_IMAGE_FOLDER,
      ctx.proposal.id,
    )
    return { ok: true, image }
  } catch (e) {
    if (e instanceof PostImageError) return { ok: false, result: { ok: false, error: e.message } }
    return { ok: false, result: { ok: false, error: GBP_POST_FAILED, detail: raw(e) } }
  }
}

export const gbpPostExecutor: ActionExecutor<'gbp_post'> = {
  preflight(ctx) {
    const clientId = ctx.proposal.clientAccountId
    const locationId = ctx.payload.locationId
    return gbpPreflight(
      clientId,
      async () => pickGbpLocationName(await getClientGbpLocationNames(clientId), locationId),
      GBP_POST_OFF,
      locationId ? GBP_LOCATION_GONE : GBP_NO_LOCATION,
    )
  },

  async execute(ctx) {
    // Approving again after a failure reuses the post the first attempt made: never a second one.
    let postId = ctx.proposal.targetId
    if (!postId) {
      const img = await postImage(ctx)
      if (!img.ok) return img.result
      const created = await createGbpPostFromPayloadWith(ctx.db, ctx.proposal.clientAccountId, {
        body: ctx.payload.body,
        ctaType: ctx.payload.ctaType ?? null,
        ctaUrl: ctx.payload.ctaUrl ?? null,
        image: img.image,
        scheduledFor: ctx.payload.scheduledFor ? new Date(ctx.payload.scheduledFor) : null,
        ...(ctx.payload.locationId ? { locationId: ctx.payload.locationId } : {}),
      })
      if (!created.ok) {
        if (created.error === GBP_NO_LOCATION || created.error === GBP_LOCATION_GONE) return { ok: false, error: created.error }
        return { ok: false, error: GBP_POST_FAILED, detail: created.error }
      }
      postId = created.postId
      await ctx.saveTarget(postId)
    }

    const res = await approveGbpPostWith(ctx.db, postId, ctx.userId)
    // "Already handled" covers every non-QUEUED status: only a post that went out or is scheduled is ok.
    if (!res.ok && res.error !== 'Already handled') return { ok: false, error: GBP_POST_FAILED, detail: res.error }
    const post = await readPost(ctx.db, postId)
    if (post?.status === 'SCHEDULED' && post.scheduledFor) return { ok: true, note: scheduledNote(new Date(post.scheduledFor)) }
    if (post?.status === 'PUBLISHED') return { ok: true, note: POSTED_NOTE }
    return { ok: false, error: GBP_POST_FAILED, detail: `${res.ok ? 'Approved' : res.error} (post ${post?.status ?? 'missing'})` }
  },

  /**
   * Takes the left-over post out (QUEUED, FAILED or SCHEDULED). Already discarded or gone is fine. A
   * PUBLISHED one (it went out, or is going out: the claim comes before Google's call, e.g. published
   * from the GBP tool page after the action failed) is kept: nothing to take back.
   */
  async discardTarget(ctx) {
    const res = await discardGbpPostWith(ctx.db, ctx.targetId)
    if (res.ok) return
    const post = await readPost(ctx.db, ctx.targetId)
    if (!post || post.status === 'DISCARDED') return
    if (post.status === 'PUBLISHED') return 'kept'
    throw new Error(`Post ${ctx.targetId} wasn't discarded (${post.status}): ${res.error}`)
  },

  async isCancellable(db, targetId) {
    return (await readPost(db, targetId))?.status === 'SCHEDULED'
  },

  async cancelScheduled(ctx) {
    const res = await discardGbpPostWith(ctx.db, ctx.targetId)
    return res.ok ? { ok: true } : { ok: false, error: NOT_CANCELLABLE, detail: res.error }
  },

  live: {
    async at(ctx, targetId) {
      return targetId ? postLiveAt(await readPost(ctx.db, targetId), ctx.now) : null
    },
    async holds(db, targetIds, now) {
      const posts = await db.gbpPost.findMany({
        where: { id: { in: targetIds }, status: 'PUBLISHED' },
        select: { id: true, scheduledFor: true, body: true, ctaType: true, ctaUrl: true, imageSource: true, imageDriveFileId: true },
      })
      return new Map(
        posts
          .filter((p) => !isAhead(p.scheduledFor, now))
          .map((p) => [
            p.id,
            {
              post: { body: p.body, ctaType: p.ctaType, ctaUrl: p.ctaUrl },
              // Only createGbpPostFromPayloadWith writes AGENT; every way to replace the image writes another source.
              runImage: p.imageSource === 'AGENT' && p.imageDriveFileId !== null,
            },
          ]),
      )
    },
  },
}

function findReview(ctx: ActionCtx<'gbp_review_reply'>) {
  return ctx.db.gbpReviewRecord.findFirst({
    where: { reviewId: ctx.payload.reviewId, clientAccountId: ctx.proposal.clientAccountId },
    select: { id: true, locationName: true, replyState: true, ownerReplyComment: true },
  })
}

export const gbpReviewReplyExecutor: ActionExecutor<'gbp_review_reply'> = {
  async preflight(ctx) {
    // Through the tenant db and the action's own client: another agency's or client's review is unavailable.
    const rec = await findReview(ctx)
    if (!rec) return { error: REVIEW_UNAVAILABLE }
    if (rec.replyState === 'POSTED' || rec.ownerReplyComment) return { error: REVIEW_HAS_REPLY }
    return gbpPreflight(ctx.proposal.clientAccountId, rec.locationName, GBP_REPLY_OFF)
  },

  async execute(ctx) {
    const rec = await findReview(ctx)
    if (!rec) return { ok: false, error: REVIEW_UNAVAILABLE }
    // Saved before the send: a run whose claim is gone stops here, before it posts.
    await ctx.saveTarget(rec.id)
    let res: Awaited<ReturnType<typeof postGbpReplyWith>>
    try {
      res = await postGbpReplyWith(ctx.db, ctx.payload.reviewId, ctx.payload.text, ctx.userId)
    } catch (e) {
      return { ok: false, error: GBP_REPLY_FAILED, detail: raw(e) }
    }
    if ('error' in res) return { ok: false, error: GBP_REPLY_FAILED, detail: res.error }
    return { ok: true, note: REPLY_NOTE }
  },

  /**
   * Nothing to take back: the target is the review record. A failed reply posted nothing, and Google
   * keeps one reply per review (posting again replaces it), so an edit or a dismiss just lets it go.
   */
  async discardTarget() {},

  live: { at: async (ctx) => ctx.now },
}
