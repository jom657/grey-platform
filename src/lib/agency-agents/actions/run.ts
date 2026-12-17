import type { AgentAccess, Prisma } from '@prisma/client'
import { tenantDb, type TenantDb } from '@/lib/tenant/db'
import prisma from '@/lib/prisma'
import { actionFeatureBlock } from '@/lib/agency-agents/features'
import {
  SCHEDULE_FAR,
  SCHEDULE_PAST,
  isActionKind,
  parseActionPayload,
  type ActionKind,
  type ActionPayloadMap,
} from './kinds'
import { ACTION_EXECUTORS } from './executors'
import type { ActionCtx, ActionExecutor, ExecResult } from './executors/types'

/**
 * The approval engine for ACTION proposals (W3 Task 6, plan Decisions 1-3 and 14): approve, edit,
 * dismiss, cancel a schedule, and the 15-minute stale sweep.
 *
 * Approve runs inline. Guards, in order (the portal action has already done requirePortalWrite, the
 * row through tenantDb and agentAccessBlock): status and executor exist, the kind's feature at
 * the row's own access level (actionFeatureBlock), the client is
 * ACTIVE, the stored payload still parses (schedule window included), the approval options parse, then
 * the claim PENDING|FAILED → RUNNING on the version the card showed, the executor's preflight, the
 * executor. Every refusal before the claim leaves the row unchanged. Stored errors are fixed public
 * texts; raw text goes only to `errorDetail` (team only, at most 500 characters).
 */

export const NOT_FOUND = 'Not found.'
export const ALREADY_APPROVED = 'Already approved.'
export const ALREADY_DISMISSED = 'Already dismissed.'
export const CHANGED = 'This action changed. Review it again.'
/** Approve on a version other than the one staff saw: they must never approve content they didn't see. */
export const APPROVE_CHANGED = 'This action changed. Look at it again before approving.'
export const NOT_AVAILABLE = "This kind of action isn't available yet."
export const NEEDS_EDIT = 'This action needs a fix before it can run. Edit it.'
export const GENERIC_FAIL = "That didn't work. Try again."
export const STALE_ACTION_ERROR = 'This action stopped before finishing. Check the result before approving it again.'
export const CLIENT_INACTIVE = 'This client is cancelled, so nothing can run for it.'
export const NOT_CANCELLABLE = "There's no schedule to cancel."
export const PUBLISHED_PARTS = 'Some channels already posted. Dismiss this and ask again.'
export const ALREADY_CREATED = 'This action already created something. Dismiss it and ask again.'
/** Edit of an action whose target already went out (or is going out): it can't be taken back. */
export const ALREADY_OUT = 'This action already went out. Dismiss it and ask again.'
export const SCHEDULE_CANCELLED = 'Schedule cancelled.'

/**
 * Thrown by `ctx.saveTarget` when this approval's claim is gone (the stale sweep failed the row, and
 * maybe another approval claimed it since). The executor stops before any send; the engine writes nothing.
 */
export class ClaimLostError extends Error {
  constructor(proposalId: string) {
    super(`The claim on action ${proposalId} was lost before its target was saved`)
    this.name = 'ClaimLostError'
  }
}

/** Decision 3: a RUNNING action older than this reads as FAILED. */
export const STALE_ACTION_MS = 15 * 60_000
const DETAIL_MAX = 500

type ActionStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED' | 'DISMISSED'

export type ApproveResult =
  | { ok: true; status: 'DONE'; url: string | null; note: string | null }
  | { ok: false; error: string; status?: ActionStatus }

type Executors = typeof ACTION_EXECUTORS
type Deps = { executors?: Executors; now?: () => Date }

const ACTION_SELECT = {
  id: true,
  clientAccountId: true,
  chatId: true,
  messageId: true,
  agentKey: true,
  access: true,
  actionKind: true,
  payload: true,
  status: true,
  version: true,
  targetId: true,
  approval: true,
  resultUrl: true,
} as const

function loadAction(db: TenantDb, id: string) {
  return db.agentProposal.findFirst({ where: { id, kind: 'ACTION' }, select: ACTION_SELECT })
}
type ActionRow = NonNullable<Awaited<ReturnType<typeof loadAction>>>

const STATUSES: readonly string[] = ['PENDING', 'RUNNING', 'DONE', 'FAILED', 'DISMISSED']

function refuse(error: string, status?: string): { ok: false; error: string; status?: ActionStatus } {
  return status && STATUSES.includes(status) ? { ok: false, error, status: status as ActionStatus } : { ok: false, error }
}

/** Why a row in this status can't be approved, edited or dismissed, or null for PENDING and FAILED. */
function decidedRefusal(status: string): string | null {
  if (status === 'PENDING' || status === 'FAILED') return null
  return status === 'DISMISSED' ? ALREADY_DISMISSED : ALREADY_APPROVED
}

/** After a claim matched nothing: an edit bumped the version, or someone else decided it. */
async function lostClaim(db: TenantDb, row: ActionRow): Promise<{ ok: false; error: string; status?: ActionStatus }> {
  const cur = await db.agentProposal.findFirst({ where: { id: row.id }, select: { status: true, version: true } })
  if (!cur) return refuse(NOT_FOUND)
  if (cur.version !== row.version) return refuse(CHANGED, cur.status)
  return refuse(decidedRefusal(cur.status) ?? ALREADY_APPROVED, cur.status)
}

function executorFor(row: ActionRow, executors: Executors): { kind: ActionKind; executor: ActionExecutor | undefined } | null {
  if (!row.actionKind || !isActionKind(row.actionKind)) return null
  return { kind: row.actionKind, executor: executors[row.actionKind] }
}

function cut(s: string | undefined | null): string | null {
  return s ? s.slice(0, DETAIL_MAX) : null
}

/** The error's name and message for the team (never the stack). */
function thrownDetail(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e)
}

function buildCtx(
  db: TenantDb,
  agencyId: string,
  userId: string,
  now: Date,
  row: ActionRow,
  payload: unknown,
  approval: unknown,
  saveTarget: (id: string) => Promise<void>,
): ActionCtx {
  const proposal = {
    id: row.id,
    clientAccountId: row.clientAccountId,
    chatId: row.chatId,
    messageId: row.messageId,
    agentKey: row.agentKey,
    targetId: row.targetId,
  }
  return {
    db,
    agencyId,
    userId,
    now,
    proposal,
    payload: payload as ActionPayloadMap[ActionKind],
    approval,
    saveTarget: async (id: string) => {
      await saveTarget(id)
      proposal.targetId = id
    },
  }
}

/**
 * The row's `wentLiveAt` after an attempt, as data for its last write: when a finished action goes live,
 * or the finish time when a failed one had already posted to some channels. Empty when nothing went live
 * or an earlier attempt already set it (read again here: only this claim can be writing it now). A read
 * that fails leaves it unset, so the agency doesn't see the action; the action's own result stands.
 */
async function liveTime(ctx: ActionCtx, executor: ActionExecutor, ok: boolean, finishedAt: Date): Promise<{ wentLiveAt?: Date }> {
  if (!executor.live) return {}
  const { id, targetId } = ctx.proposal
  try {
    const partly = !ok && targetId !== null && (await executor.hasPublishedParts?.(ctx.db, targetId)) === true
    const at = ok ? await executor.live.at({ ...ctx, now: finishedAt }, targetId) : partly ? finishedAt : null
    if (!at) return {}
    const cur = await ctx.db.agentProposal.findFirst({ where: { id }, select: { wentLiveAt: true } })
    return cur?.wentLiveAt ? {} : { wentLiveAt: at }
  } catch (e) {
    console.error(`[agent-actions] the live time of ${id} couldn't be read:`, thrownDetail(e))
    return {}
  }
}

/** Options staff sent on Approve, through the executor's schema and its own rule. */
function parseApproval(
  executor: ActionExecutor,
  approval: unknown,
  payload: ActionPayloadMap[ActionKind],
): { ok: true; value: unknown } | { ok: false; error: string } {
  if (!executor.approvalSchema) {
    return approval === undefined || approval === null ? { ok: true, value: undefined } : { ok: false, error: NEEDS_EDIT }
  }
  const parsed = executor.approvalSchema.safeParse(approval)
  if (!parsed.success) return { ok: false, error: NEEDS_EDIT }
  const text = executor.checkApproval?.(payload, parsed.data) ?? null
  return text ? { ok: false, error: text } : { ok: true, value: parsed.data }
}

/** RUNNING actions started more than 15 minutes ago become FAILED with the check-first text. */
export async function failStaleActions(
  db: TenantDb,
  where: { chatId?: string; clientAccountId?: string; access?: AgentAccess },
  now: Date = new Date(),
): Promise<number> {
  const res = await db.agentProposal.updateMany({
    where: {
      ...(where.chatId !== undefined ? { chatId: where.chatId } : {}),
      ...(where.clientAccountId !== undefined ? { clientAccountId: where.clientAccountId } : {}),
      ...(where.access !== undefined ? { access: where.access } : {}),
      kind: 'ACTION',
      status: 'RUNNING',
      startedAt: { lt: new Date(now.getTime() - STALE_ACTION_MS) },
    },
    data: { status: 'FAILED', error: STALE_ACTION_ERROR, finishedAt: now },
  })
  return res.count
}

/**
 * Approves a PENDING or FAILED action and runs it. `version` is the one the card showed: another
 * version refuses before any claim. Only one approval claims it; a lost claim runs nothing.
 */
export async function approveAction(
  agencyId: string,
  proposalId: string,
  userId: string,
  version: number,
  approval?: unknown,
  deps: Deps = {},
): Promise<ApproveResult> {
  const executors = deps.executors ?? ACTION_EXECUTORS
  const clock = deps.now ?? (() => new Date())
  const db = tenantDb(agencyId)

  let row = await loadAction(db, proposalId)
  if (!row) return refuse(NOT_FOUND)
  // A RUNNING row left by a dead process reads FAILED before the status check.
  if ((await failStaleActions(db, { chatId: row.chatId }, clock())) > 0) {
    row = await loadAction(db, proposalId)
    if (!row) return refuse(NOT_FOUND)
  }

  const decided = decidedRefusal(row.status)
  if (decided) return refuse(decided, row.status)
  if (!Number.isInteger(version) || version !== row.version) return refuse(APPROVE_CHANGED, row.status)
  const found = executorFor(row, executors)
  if (!found?.executor) return refuse(NOT_AVAILABLE, row.status)
  const { kind, executor } = found

  // Agency is platform-only, so raw prisma; the row above proved the agency.
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } })
  if (!agency) return refuse(NOT_FOUND)
  const blocked = actionFeatureBlock(agency, kind, row.access)
  if (blocked) return refuse(blocked, row.status)
  const client = await db.clientAccount.findFirst({ where: { id: row.clientAccountId, status: 'ACTIVE' }, select: { id: true } })
  if (!client) return refuse(CLIENT_INACTIVE, row.status)

  const now = clock()
  const parsed = parseActionPayload(kind, row.payload, now, { stored: true })
  if (!parsed.ok) {
    const scheduleText = parsed.error === SCHEDULE_PAST || parsed.error === SCHEDULE_FAR
    return refuse(scheduleText ? parsed.error : NEEDS_EDIT, row.status)
  }
  const options = parseApproval(executor, approval, parsed.data)
  if (!options.ok) return refuse(options.error, row.status)

  const claimed = await db.agentProposal.updateMany({
    where: { id: row.id, status: row.status, version: row.version },
    data: {
      status: 'RUNNING',
      decidedById: userId,
      decidedAt: now,
      startedAt: now,
      finishedAt: null,
      attempts: { increment: 1 },
      error: null,
      errorDetail: null,
      ...(executor.approvalSchema ? { approval: options.value as Prisma.InputJsonValue } : {}),
    },
  })
  if (claimed.count === 0) {
    const lost = await lostClaim(db, row)
    return lost.error === CHANGED ? refuse(APPROVE_CHANGED, lost.status) : lost
  }

  // Writes after the claim are conditional on this claim still holding (RUNNING, our startedAt). A
  // target save that matches nothing throws, so the executor stops before it sends anything.
  const mine = { id: row.id, status: 'RUNNING' as const, startedAt: now }
  const ctx = buildCtx(db, agencyId, userId, now, row, parsed.data, options.value, async (targetId) => {
    const saved = await db.agentProposal.updateMany({ where: mine, data: { targetId } })
    if (saved.count === 0) throw new ClaimLostError(row.id)
  })

  let result: ExecResult
  try {
    const pre = await executor.preflight(ctx)
    result = pre ? { ok: false, error: pre.error, detail: pre.detail } : await executor.execute(ctx)
  } catch (e) {
    if (e instanceof ClaimLostError) {
      // The sweep already failed the row (and another approval may hold it now): write nothing.
      console.error(`[agent-actions] ${kind} ${row.id} stopped:`, e.message)
      const cur = await db.agentProposal.findFirst({ where: { id: row.id }, select: { status: true } })
      return refuse(STALE_ACTION_ERROR, cur?.status)
    }
    console.error(`[agent-actions] ${kind} ${row.id} threw:`, thrownDetail(e))
    result = { ok: false, error: GENERIC_FAIL, detail: thrownDetail(e) }
  }

  const finishedAt = clock()
  const live = await liveTime(ctx, executor, result.ok, finishedAt)
  if (result.ok) {
    const url = result.url ?? null
    const note = result.note ?? null
    await db.agentProposal.updateMany({
      where: mine,
      data: { status: 'DONE', resultUrl: url, resultNote: note, error: null, errorDetail: null, finishedAt, ...live },
    })
    return { ok: true, status: 'DONE', url, note }
  }
  await db.agentProposal.updateMany({
    where: mine,
    data: { status: 'FAILED', error: result.error, errorDetail: cut(result.detail), finishedAt, ...live },
  })
  return refuse(result.error, 'FAILED')
}

/**
 * Sends an earlier attempt's target through the feature's discard helper. `none`: no target;
 * `unavailable`: a target the kind can't discard (no executor or no `discardTarget`); `kept`: the
 * target already went out or is going out, so there is nothing to take back; `failed`: the helper
 * threw. Only `discarded` lets the caller clear `targetId`, so a live target is never orphaned.
 */
async function discardLeftover(
  db: TenantDb,
  agencyId: string,
  userId: string,
  now: Date,
  row: ActionRow,
  executor: ActionExecutor | undefined,
): Promise<'none' | 'discarded' | 'unavailable' | 'kept' | 'failed'> {
  if (!row.targetId) return 'none'
  if (!executor?.discardTarget) return 'unavailable'
  const ctx = buildCtx(db, agencyId, userId, now, row, row.payload, row.approval ?? undefined, async () => {})
  try {
    return (await executor.discardTarget({ ...ctx, targetId: row.targetId })) === 'kept' ? 'kept' : 'discarded'
  } catch (e) {
    console.error(`[agent-actions] discarding the target of ${row.id} failed:`, thrownDetail(e))
    return 'failed'
  }
}

/**
 * Edits a PENDING or FAILED action's payload. `version` is the one staff saw; the stored `current`
 * (server-filled at propose time) is kept. An earlier attempt's target is discarded first (as `userId`);
 * the edit is refused when part of it already went out (or is going out) or the kind can't discard it.
 * The edit puts the action back to PENDING with `version + 1`.
 */
/** Keys an edit can't change: they come from propose_action's checks (a post's location, checked against the client's profiles). */
const SERVER_FIELDS: Partial<Record<ActionKind, string[]>> = { gbp_post: ['locationId', 'locationTitle'] }

function keepServerFields(kind: ActionKind, input: Record<string, unknown>, stored: Record<string, unknown> | null): Record<string, unknown> {
  for (const key of SERVER_FIELDS[kind] ?? []) {
    if (stored && key in stored) input[key] = stored[key]
    else delete input[key]
  }
  return input
}

export async function editAction(
  agencyId: string,
  proposalId: string,
  userId: string,
  payload: unknown,
  version: number,
  deps: Deps = {},
): Promise<{ ok: true; version: number } | { ok: false; error: string }> {
  const executors = deps.executors ?? ACTION_EXECUTORS
  const clock = deps.now ?? (() => new Date())
  const db = tenantDb(agencyId)

  const row = await loadAction(db, proposalId)
  if (!row) return { ok: false, error: NOT_FOUND }
  const decided = decidedRefusal(row.status)
  if (decided) return { ok: false, error: decided }
  if (!Number.isInteger(version) || version !== row.version) return { ok: false, error: CHANGED }
  const found = executorFor(row, executors)
  if (!found) return { ok: false, error: NOT_AVAILABLE }

  const stored = row.payload as Record<string, unknown> | null
  const input =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? keepServerFields(found.kind, { ...(payload as Record<string, unknown>), ...(stored && 'current' in stored ? { current: stored.current } : {}) }, stored)
      : payload
  const now = clock()
  const parsed = parseActionPayload(found.kind, input, now, { stored: true })
  if (!parsed.ok) return { ok: false, error: parsed.error }

  if (row.targetId && found.executor?.hasPublishedParts && (await found.executor.hasPublishedParts(db, row.targetId))) {
    return { ok: false, error: PUBLISHED_PARTS }
  }
  const discard = await discardLeftover(db, agencyId, userId, now, row, found.executor)
  if (discard === 'unavailable') return { ok: false, error: ALREADY_CREATED }
  if (discard === 'kept') return { ok: false, error: ALREADY_OUT }
  if (discard === 'failed') return { ok: false, error: GENERIC_FAIL }

  const claimed = await db.agentProposal.updateMany({
    where: { id: row.id, status: row.status, version: row.version },
    data: {
      payload: parsed.data as Prisma.InputJsonValue,
      version: row.version + 1,
      status: 'PENDING',
      error: null,
      errorDetail: null,
      ...(discard === 'discarded' ? { targetId: null } : {}),
    },
  })
  if (claimed.count === 0) {
    const lost = await lostClaim(db, row)
    return { ok: false, error: lost.error }
  }
  return { ok: true, version: row.version + 1 }
}

/**
 * Dismisses a PENDING or FAILED action. An earlier attempt's target is discarded first; a target the
 * kind can't discard, or one that already went out or is going out, stays on the row (traceable, and a
 * DISMISSED row can't be approved again).
 */
export async function dismissAction(
  agencyId: string,
  proposalId: string,
  userId: string,
  deps: Deps = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const executors = deps.executors ?? ACTION_EXECUTORS
  const clock = deps.now ?? (() => new Date())
  const db = tenantDb(agencyId)

  const row = await loadAction(db, proposalId)
  if (!row) return { ok: false, error: NOT_FOUND }
  const decided = decidedRefusal(row.status)
  if (decided) return { ok: false, error: decided }

  const now = clock()
  const discard = await discardLeftover(db, agencyId, userId, now, row, executorFor(row, executors)?.executor)
  if (discard === 'failed') return { ok: false, error: GENERIC_FAIL }
  const res = await db.agentProposal.updateMany({
    where: { id: row.id, status: row.status, version: row.version },
    data: { status: 'DISMISSED', decidedById: userId, decidedAt: now, ...(discard === 'discarded' ? { targetId: null } : {}) },
  })
  if (res.count === 0) {
    const lost = await lostClaim(db, row)
    return { ok: false, error: lost.error }
  }
  return { ok: true }
}

/** Cancels the schedule of a DONE action whose target is still cancellable (a scheduled post). */
export async function cancelActionSchedule(
  agencyId: string,
  proposalId: string,
  userId: string,
  deps: Deps = {},
): Promise<ApproveResult> {
  const executors = deps.executors ?? ACTION_EXECUTORS
  const clock = deps.now ?? (() => new Date())
  const db = tenantDb(agencyId)

  const row = await loadAction(db, proposalId)
  if (!row) return refuse(NOT_FOUND)
  const executor = executorFor(row, executors)?.executor
  const targetId = row.targetId
  if (row.status !== 'DONE' || !targetId || !executor?.cancelScheduled) return refuse(NOT_CANCELLABLE, row.status)
  if (executor.isCancellable && !(await executor.isCancellable(db, targetId))) return refuse(NOT_CANCELLABLE, row.status)

  const ctx = buildCtx(db, agencyId, userId, clock(), row, row.payload, row.approval ?? undefined, async () => {})
  let result: ExecResult
  try {
    result = await executor.cancelScheduled({ ...ctx, targetId })
  } catch (e) {
    console.error(`[agent-actions] cancelling the schedule of ${row.id} threw:`, thrownDetail(e))
    result = { ok: false, error: GENERIC_FAIL }
  }
  if (!result.ok) {
    if (result.detail) console.error(`[agent-actions] cancelling the schedule of ${row.id} failed:`, result.detail)
    return refuse(result.error, row.status)
  }
  await db.agentProposal.updateMany({ where: { id: row.id, status: 'DONE' }, data: { resultNote: SCHEDULE_CANCELLED, wentLiveAt: null } })
  return { ok: true, status: 'DONE', url: row.resultUrl ?? null, note: SCHEDULE_CANCELLED }
}
