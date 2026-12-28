import type { z } from 'zod'
import type { TenantDb } from '@/lib/tenant/db'
import type { ActionKind, ActionPayloadMap } from '../kinds'
import type { LiveTarget } from '../preview'

/**
 * What an executor gets when staff approve an action (W3 Task 6). The engine (`run.ts`) has already
 * checked the agent switch, the feature key, the client, the payload and the approval options, and
 * claimed the row (RUNNING). `proposal.targetId` is the feature row an earlier attempt made: reuse it
 * instead of making a second one.
 */
export type ActionCtx<K extends ActionKind = ActionKind> = {
  db: TenantDb
  agencyId: string
  userId: string
  now: Date
  proposal: {
    id: string
    clientAccountId: string
    chatId: string
    messageId: string | null
    agentKey: string
    targetId: string | null
  }
  payload: ActionPayloadMap[K]
  /** The options staff sent, parsed by the executor's `approvalSchema`; `undefined` when it has none. */
  approval: unknown
  /**
   * Stores the feature row or external id as soon as it exists, so approving again reuses it. Throws
   * when this approval's claim is gone (stale sweep): call it before the outbound send wherever the
   * id exists by then, so a late run stops before it sends.
   */
  saveTarget(id: string): Promise<void>
}

/** `error` is a fixed public text; `detail` (raw provider text) goes only to `errorDetail` (team only). */
export type ExecResult = { ok: true; url?: string | null; note?: string | null } | { ok: false; error: string; detail?: string }

export type PreflightResult = { error: string; detail?: string } | null

export type ActionExecutor<K extends ActionKind = ActionKind> = {
  /** Options staff pass on Approve. Kinds without one take none: options sent to them are refused. */
  approvalSchema?: z.ZodType
  /** The kind's own rule on the parsed options: a public refusal text, or null. */
  checkApproval?(payload: ActionPayloadMap[K], approval: unknown): string | null
  /** Connection, channel and OUTBOUND_MODE checks, before any feature row is made. */
  preflight(ctx: ActionCtx<K>): Promise<PreflightResult>
  execute(ctx: ActionCtx<K>): Promise<ExecResult>
  /**
   * Discards the target a FAILED attempt left, before an edit or a dismiss. `'kept'`: the target already
   * went out or is going out, so nothing can be taken back (dismiss keeps `targetId`, edit refuses).
   * Throws only on a real failure (try again).
   */
  discardTarget?(ctx: ActionCtx<K> & { targetId: string }): Promise<void | 'kept'>
  /** Whether a DONE action's target can still have its schedule cancelled. */
  isCancellable?(db: TenantDb, targetId: string): Promise<boolean>
  /** Cancels a DONE action's scheduled target. */
  cancelScheduled?(ctx: ActionCtx<K> & { targetId: string }): Promise<ExecResult>
  /** True when part of the target already went out (a social post with PUBLISHED channels): an edit is refused. */
  hasPublishedParts?(db: TenantDb, targetId: string): Promise<boolean>
  /**
   * Only for kinds that change something the public sees; drafts, SEO fixes and files have none, so an
   * agency never sees our team's. `at`: when a finished action went or goes live (`ctx.now` is the finish
   * time), or null. `holds`, for posts: which of these targets are really out at `now`, read from the
   * post itself. A kind without `holds` is live from `at` on.
   */
  live?: {
    at(ctx: ActionCtx<K>, targetId: string | null): Promise<Date | null>
    holds?(db: TenantDb, targetIds: string[], now: Date): Promise<Map<string, LiveTarget>>
  }
}

/** Is this result note one of a scheduled post ("Scheduled for ...")? It is wrong once the post is out. */
export const isScheduleNote = (note: string | null): boolean => note?.startsWith('Scheduled ') === true

/** Is the post's own time still ahead? */
export function isAhead(scheduledFor: Date | string | null, now: Date): scheduledFor is Date | string {
  return scheduledFor !== null && new Date(scheduledFor).getTime() > now.getTime()
}

/** `live.at` for a post: its scheduled time while that is ahead, else now; null when the post is gone. */
export function postLiveAt(post: { scheduledFor: Date | string | null } | null, now: Date): Date | null {
  if (!post) return null
  return isAhead(post.scheduledFor, now) ? new Date(post.scheduledFor) : now
}
