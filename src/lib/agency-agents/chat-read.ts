// What the agent chat screens read (Plan 5, Task 5): the view types and the loaders behind the
// chat actions. Every loader takes the caller's tenantDb(agencyId), so it only ever sees that
// agency's chats, messages, files and work, and filters by the viewer (visibility.ts), so an agency user
// never gets our team's own chats or work. File bytes (AgentFile.data) are never selected.
import type { AgentAccess } from '@prisma/client'
import type { PortalContext } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { broadcastRunEvent } from '@/lib/agents/skills/run-broadcaster'
import { chatChannel } from '@/lib/agency-agents/chat-events'
import { AGENT_LABELS, missingForAgent, type AgentKey } from '@/lib/agency-agents/brain-profile'
import { canWriteInChat, visibleWork } from '@/lib/agency-agents/visibility'
import { BRAIN_LISTS, BRAIN_SECTIONS } from '@/lib/clients/brain'
import type { TenantDb } from '@/lib/tenant/db'
import { newTokens } from '@/lib/ai-usage/usage'
import { largeFileExpiresAt, storedLargeFiles } from '@/lib/agency-agents/run-files'
import { isActionKind, type ActionKind, type ActionPayloadMap } from '@/lib/agency-agents/actions/kinds'
import { describeAction, type ActionPreview, type DescribeExtras } from '@/lib/agency-agents/actions/preview'
import { ACTION_EXECUTORS } from '@/lib/agency-agents/actions/executors'
import { failStaleActions } from '@/lib/agency-agents/actions/run'
import { resolveSocialRoute } from '@/lib/blog/social-posts'

export type ChatSummary = {
  id: string
  title: string
  agentKey: AgentKey
  /** Whose chat it is. Always AGENCY for an agency user, who never gets a TEAM chat. */
  access: AgentAccess
  clientAccountId: string | null
  updatedAt: string
}

export type FileView = { id: string; name: string; size: number }

/** A large run file the sidecar keeps for 7 days; staff can save it to Drive until then. */
export type LargeFileView = { name: string; size: number; expiresAt: string; expired: boolean; driveUrl: string | null }

export type DeliverableView = {
  id: string
  kind: string
  title: string
  body: string
  clientAccountId: string
  clientName: string
  files: FileView[]
  driveUrl: string | null
  wordpressPostId: string | null
  canWordPress: boolean
  createdAt: string
}

export type ProposalView = {
  id: string
  kind: 'BRAIN_UPDATE' | 'TASK'
  summary: string
  detail: string
  clientAccountId: string
  clientName: string
  status: string
}

export type ActionStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED' | 'DISMISSED'

/** An agent action (W3) as its card shows it. Built only by `toActionViews`. */
export type ActionView = {
  id: string
  actionKind: ActionKind
  status: ActionStatus
  /** The version staff saw; Edit sends it back so a stale edit is refused. */
  version: number
  /** The stored payload, for the Edit dialog. */
  payload: Record<string, unknown>
  preview: ActionPreview
  /** The run file the preview's image names (same reply), served by /api/agency-agents/files/<id>. */
  imageFileId: string | null
  clientAccountId: string
  clientName: string
  agentKey: string
  /** A fixed public text. */
  error: string | null
  /** Raw provider text. Only present for the platform team; the key is left out entirely for agency users. */
  errorDetail?: string
  resultUrl: string | null
  resultNote: string | null
  /** A DONE action whose scheduled target can still be cancelled (through its executor). */
  canCancel: boolean
  /** Business Profile updates only: when the client's newest DONE profile update finished (ISO), else null. */
  lastProfileUpdateAt: string | null
  createdAt: string
}

export type ReplyUsageView = {
  tokens: number
  cacheReads: number
  inputTokens: number
  outputTokens: number
  cacheWrites: number
  steps: number | null
  seconds: number | null
  /** Only present for the platform team; the key is left out entirely for agency users. */
  costUsd?: number
}

export type ChatMessageView = {
  id: string
  role: 'USER' | 'ASSISTANT'
  content: string
  status: string | null
  error: string | null
  statusLines: string[]
  createdAt: string
  files: FileView[]
  largeFiles: LargeFileView[]
  deliverables: DeliverableView[]
  proposals: ProposalView[]
  actions: ActionView[]
  usage: ReplyUsageView | null
}

export type ChatView = {
  chat: ChatSummary
  messages: ChatMessageView[]
  running: boolean
  access: AgentAccess
  /** May this viewer send and stop in this chat? */
  canWrite: boolean
  /** May this viewer approve, save or dismiss the work in it? */
  canAct: boolean
  missingBrain: string[]
}

export const NEW_CHAT_TITLE = 'New chat'
export const STALE_RUN_MS = 30 * 60 * 1000
export const STALE_RUN_ERROR = 'The agent stopped before finishing. Please try again.'
export const ACTIVE_RUN_STATUSES = ['QUEUED', 'RUNNING'] as const

const MESSAGES_SHOWN = 200
const UNNAMED_CLIENT = 'Unnamed client'

/**
 * The chat's title after its first message: the text's first 60 characters, on one line. Counted
 * by code point, so an emoji is never cut in half.
 */
export function chatTitleFrom(text: string): string {
  return Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, 60).join('') || NEW_CHAT_TITLE
}

export function toChatSummary(c: {
  id: string
  title: string
  agentKey: string
  access: AgentAccess
  clientAccountId: string | null
  updatedAt: Date
}): ChatSummary {
  return {
    id: c.id,
    title: c.title,
    // Only createAgentChat makes chats, so this is the assistant or one of the old agents.
    agentKey: c.agentKey as AgentKey,
    access: c.access,
    clientAccountId: c.clientAccountId,
    updatedAt: c.updatedAt.toISOString(),
  }
}

/**
 * Marks a reply QUEUED or RUNNING for over 30 minutes FAILED (its run died: a restart, a lost job),
 * so the chat doesn't stay busy forever. Conditional on the status, so a run that finishes at the
 * same moment keeps its result. Tells an open stream. Returns how many it marked.
 */
export async function failStaleRuns(db: TenantDb, chatId: string, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - STALE_RUN_MS)
  const res = await db.agentChatMessage.updateMany({
    where: {
      chatId,
      OR: [
        { status: 'QUEUED', createdAt: { lt: cutoff } },
        { status: 'RUNNING', startedAt: { lt: cutoff } },
        { status: 'RUNNING', startedAt: null, createdAt: { lt: cutoff } },
      ],
    },
    data: { status: 'FAILED', error: STALE_RUN_ERROR, finishedAt: now },
  })
  if (res.count > 0) broadcastRunEvent(chatChannel(chatId), { type: 'error', message: STALE_RUN_ERROR })
  return res.count
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)]
}

/** The saved Google Doc (Task 6 uploads the deliverable as a Doc). */
function driveDocUrl(driveFileId: string | null): string | null {
  return driveFileId ? `https://docs.google.com/document/d/${driveFileId}/edit` : null
}

/**
 * Which of these clients have a usable WordPress login in Blog settings (the login a WordPress
 * draft is sent with). Raw prisma because tenantDb refuses filters on `...Enc` columns; only the
 * client id comes back, never the login. The ids must already be the caller's own clients (they
 * come from rows read through tenantDb).
 */
async function wordpressReadyClients(clientIds: string[]): Promise<Set<string>> {
  if (clientIds.length === 0) return new Set()
  const rows = await prisma.blogAutomationConfig.findMany({
    where: {
      clientAccountId: { in: clientIds },
      AND: [{ wpAppPasswordEnc: { not: null } }, { wpAppPasswordEnc: { not: '' } }],
    },
    select: { clientAccountId: true, wpSiteUrl: true, wpUsername: true },
  })
  return new Set(rows.filter((r) => r.wpSiteUrl?.trim() && r.wpUsername?.trim()).map((r) => r.clientAccountId))
}

const DELIVERABLE_SELECT = {
  id: true,
  kind: true,
  title: true,
  body: true,
  clientAccountId: true,
  files: true,
  driveFileId: true,
  wordpressPostId: true,
  messageId: true,
  createdAt: true,
  clientAccount: { select: { businessName: true } },
} as const

type DeliverableRow = {
  id: string
  kind: string
  title: string
  body: string
  clientAccountId: string
  files: unknown
  driveFileId: string | null
  wordpressPostId: string | null
  messageId: string | null
  createdAt: Date
  clientAccount: { businessName: string | null } | null
}

/**
 * Deliverable rows as views. `files` holds the names the agent gave; each is matched to the file
 * the run stored (same reply, same name). Names with no stored file are left out.
 */
async function toDeliverableViews(db: TenantDb, rows: DeliverableRow[]): Promise<DeliverableView[]> {
  if (rows.length === 0) return []
  const messageIds = unique(rows.map((r) => r.messageId).filter((id): id is string => !!id))
  const [stored, wordpress] = await Promise.all([
    messageIds.length
      ? db.agentFile.findMany({
          where: { messageId: { in: messageIds } },
          select: { id: true, name: true, size: true, messageId: true },
          orderBy: { createdAt: 'asc' },
        })
      : Promise.resolve([] as { id: string; name: string; size: number; messageId: string }[]),
    wordpressReadyClients(unique(rows.map((r) => r.clientAccountId))),
  ])
  return rows.map((r) => {
    const names = new Set(stringList(r.files))
    const files = r.messageId
      ? stored.filter((f) => f.messageId === r.messageId && names.has(f.name)).map(({ id, name, size }) => ({ id, name, size }))
      : []
    return {
      id: r.id,
      kind: r.kind,
      title: r.title,
      body: r.body,
      clientAccountId: r.clientAccountId,
      clientName: r.clientAccount?.businessName || UNNAMED_CLIENT,
      files,
      driveUrl: driveDocUrl(r.driveFileId),
      wordpressPostId: r.wordpressPostId,
      canWordPress: wordpress.has(r.clientAccountId),
      createdAt: r.createdAt.toISOString(),
    }
  })
}

/** A reply's stored `largeFiles` for the screen. Nothing before the reply finished. */
export function toLargeFileViews(raw: unknown, finishedAt: Date | null, now: Date): LargeFileView[] {
  if (!finishedAt) return []
  const expiresAt = largeFileExpiresAt(finishedAt)
  return storedLargeFiles(raw).map((f) => ({
    name: f.name,
    size: f.size,
    expiresAt: expiresAt.toISOString(),
    expired: expiresAt.getTime() <= now.getTime(),
    driveUrl: f.driveUrl ?? null,
  }))
}

function brainPartLabel(key: string): string {
  return BRAIN_SECTIONS.find((s) => s.key === key)?.label ?? BRAIN_LISTS.find((l) => l.key === key)?.label ?? key
}

/** The one-line summary and the detail text of a proposal, from its stored payload. */
export function describeProposal(kind: 'BRAIN_UPDATE' | 'TASK', payload: unknown): { summary: string; detail: string } {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string).trim() : '')
  if (kind === 'TASK') {
    const due = str('dueDate')
    return {
      summary: `New task: ${str('title') || 'Untitled'}`,
      detail: [str('description'), due ? `Due ${due}` : ''].filter(Boolean).join('\n\n'),
    }
  }
  const label = brainPartLabel(str('section'))
  const reason = str('reason')
  return {
    summary: `${str('mode') === 'replace' ? 'Replace' : 'Add to'} ${label} in the Brain`,
    detail: [str('text'), reason ? `Why: ${reason}` : ''].filter(Boolean).join('\n\n'),
  }
}

type ProposalRow = {
  id: string
  kind: 'BRAIN_UPDATE' | 'TASK' | 'ACTION'
  payload: unknown
  status: string
  clientAccountId: string
  messageId: string | null
  clientAccount: { businessName: string | null } | null
}

function toProposalView(r: ProposalRow & { kind: 'BRAIN_UPDATE' | 'TASK' }): ProposalView {
  return {
    id: r.id,
    kind: r.kind,
    ...describeProposal(r.kind, r.payload),
    clientAccountId: r.clientAccountId,
    clientName: r.clientAccount?.businessName || UNNAMED_CLIENT,
    status: r.status,
  }
}

// ---- agent actions (W3) ----------------------------------------------------------------------

const ACTION_STATUSES: readonly string[] = ['PENDING', 'RUNNING', 'DONE', 'FAILED', 'DISMISSED']
const OPEN_ACTION_STATUSES = ['PENDING', 'RUNNING', 'FAILED'] as const
const DECIDED_ACTION_STATUSES = ['DONE', 'DISMISSED'] as const
const OPEN_ACTIONS_SHOWN = 100
const DECIDED_ACTIONS_SHOWN = 30
const UNKNOWN_ACTION_TITLE = 'Agent action'

const ACTION_ROW_SELECT = {
  id: true,
  kind: true,
  clientAccountId: true,
  chatId: true,
  messageId: true,
  agentKey: true,
  actionKind: true,
  payload: true,
  status: true,
  version: true,
  targetId: true,
  error: true,
  errorDetail: true,
  resultUrl: true,
  resultNote: true,
  createdAt: true,
  clientAccount: { select: { businessName: true } },
} as const

export type ActionRow = {
  id: string
  clientAccountId: string
  chatId: string
  messageId: string | null
  agentKey: string
  actionKind: string | null
  payload: unknown
  status: string
  version: number
  targetId: string | null
  error: string | null
  errorDetail: string | null
  resultUrl: string | null
  resultNote: string | null
  createdAt: Date
  clientAccount: { businessName: string | null } | null
}

/** What `visibleWork(me)` gives: the viewer's filter on work. */
type Visible = ReturnType<typeof visibleWork>

type Via = NonNullable<DescribeExtras['via']>

function payloadObject(p: unknown): Record<string, unknown> {
  return p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : {}
}

function payloadString(p: Record<string, unknown>, key: string): string | null {
  const v = p[key]
  return typeof v === 'string' && v ? v : null
}

/**
 * The preview of a stored payload. The payload was checked when the agent proposed it (and on every
 * edit), but it is described as stored, without the schedule window, so a passed time still shows; a
 * payload that can't be described shows a plain title instead of failing the whole chat.
 */
function previewOf(kind: ActionKind, payload: Record<string, unknown>, extras: DescribeExtras): ActionPreview {
  try {
    return describeAction(kind, payload as ActionPayloadMap[ActionKind], extras)
  } catch {
    return { title: UNKNOWN_ACTION_TITLE, fields: [], body: null, imageFile: null, scheduledFor: null, via: null, review: null, profile: null }
  }
}

/**
 * The posting route of each client with a social post on screen, for the preview's via line
 * (`resolveSocialRoute`, once per client). A route that can't be read shows no via line.
 */
async function socialVias(db: TenantDb, clientIds: string[]): Promise<Map<string, Via>> {
  const routes = await Promise.all(
    clientIds.map(async (id) => {
      try {
        return [id, (await resolveSocialRoute(db, id)).via] as const
      } catch (e) {
        console.error(`[agent-actions] social route for ${id} failed:`, e instanceof Error ? e.message : String(e))
        return null
      }
    }),
  )
  return new Map(routes.filter((r): r is readonly [string, Via] => r !== null))
}

/** The ids of DONE actions whose target can still have its schedule cancelled, asked of each kind's executor. */
async function cancellableActions(db: TenantDb, rows: { id: string; kind: ActionKind; status: string; targetId: string | null }[]): Promise<Set<string>> {
  const ids = await Promise.all(
    rows.map(async (r) => {
      if (r.status !== 'DONE' || !r.targetId) return null
      const executor = ACTION_EXECUTORS[r.kind]
      if (!executor?.cancelScheduled) return null
      try {
        if (executor.isCancellable && !(await executor.isCancellable(db, r.targetId))) return null
      } catch (e) {
        console.error(`[agent-actions] isCancellable for ${r.id} threw:`, e instanceof Error ? e.message : String(e))
        return null
      }
      return r.id
    }),
  )
  return new Set(ids.filter((id): id is string => id !== null))
}

/** The finish time of the newest DONE Business Profile update the viewer may see, per client (one read). */
async function lastProfileUpdates(db: TenantDb, clientIds: string[], visible: Visible): Promise<Map<string, string>> {
  const rows = (await db.agentProposal.findMany({
    where: { clientAccountId: { in: clientIds }, kind: 'ACTION', actionKind: 'gbp_profile_update', status: 'DONE', ...visible },
    orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
    distinct: ['clientAccountId'],
    select: { clientAccountId: true, finishedAt: true },
  })) as { clientAccountId: string; finishedAt: Date | null }[]
  const out = new Map<string, string>()
  for (const r of rows) if (r.finishedAt && !out.has(r.clientAccountId)) out.set(r.clientAccountId, r.finishedAt.toISOString())
  return out
}

/**
 * ACTION rows as cards, in the order given. Batched: one read for the reviews being answered
 * (`gbp_review_reply`), one for the image files the payloads name (same reply, same name), one for the
 * last DONE profile update of each client with a profile update on screen, and the executors for
 * `canCancel`. Rows of a kind or status this build doesn't know are left out.
 * `errorDetail` is set only for the team. `now` is the read's clock.
 */
export async function toActionViews(db: TenantDb, rows: ActionRow[], opts: { team: boolean; visible: Visible; now: Date }): Promise<ActionView[]> {
  const known = rows.flatMap((r) =>
    r.actionKind && isActionKind(r.actionKind) && ACTION_STATUSES.includes(r.status)
      ? [{ ...r, kind: r.actionKind, data: payloadObject(r.payload) }]
      : [],
  )
  if (known.length === 0) return []

  const reviewRows = known.filter((r) => r.kind === 'gbp_review_reply' && payloadString(r.data, 'reviewId'))
  const imageRows = known.filter((r) => r.messageId && payloadString(r.data, 'imageFile'))
  const socialClients = unique(known.filter((r) => r.kind === 'social_post').map((r) => r.clientAccountId))
  const profileClients = unique(known.filter((r) => r.kind === 'gbp_profile_update').map((r) => r.clientAccountId))

  const [reviews, images, vias, cancellable, profileUpdates] = await Promise.all([
    reviewRows.length
      ? db.gbpReviewRecord.findMany({
          where: {
            reviewId: { in: unique(reviewRows.map((r) => payloadString(r.data, 'reviewId') as string)) },
            clientAccountId: { in: unique(reviewRows.map((r) => r.clientAccountId)) },
          },
          select: { reviewId: true, clientAccountId: true, reviewer: true, starRating: true, comment: true },
        })
      : Promise.resolve([] as { reviewId: string; clientAccountId: string; reviewer: string; starRating: number; comment: string | null }[]),
    imageRows.length
      ? db.agentFile.findMany({
          where: {
            messageId: { in: unique(imageRows.map((r) => r.messageId as string)) },
            name: { in: unique(imageRows.map((r) => payloadString(r.data, 'imageFile') as string)) },
          },
          select: { id: true, name: true, messageId: true },
          orderBy: { createdAt: 'asc' },
        })
      : Promise.resolve([] as { id: string; name: string; messageId: string }[]),
    socialClients.length ? socialVias(db, socialClients) : Promise.resolve(new Map<string, Via>()),
    cancellableActions(db, known),
    profileClients.length ? lastProfileUpdates(db, profileClients, opts.visible) : Promise.resolve(new Map<string, string>()),
  ])

  return known.map((r) => {
    const reviewId = r.kind === 'gbp_review_reply' ? payloadString(r.data, 'reviewId') : null
    const review = reviewId ? reviews.find((x) => x.reviewId === reviewId && x.clientAccountId === r.clientAccountId) : undefined
    const extras: DescribeExtras = {
      ...(review ? { review: { reviewer: review.reviewer, stars: review.starRating, comment: review.comment ?? '' } } : {}),
      ...(vias.has(r.clientAccountId) ? { via: vias.get(r.clientAccountId) } : {}),
    }
    const imageName = payloadString(r.data, 'imageFile')
    const image = imageName && r.messageId ? images.find((f) => f.messageId === r.messageId && f.name === imageName) : undefined
    const view: ActionView = {
      id: r.id,
      actionKind: r.kind,
      status: r.status as ActionStatus,
      version: r.version,
      payload: r.data,
      preview: previewOf(r.kind, r.data, extras),
      imageFileId: image?.id ?? null,
      clientAccountId: r.clientAccountId,
      clientName: r.clientAccount?.businessName || UNNAMED_CLIENT,
      agentKey: r.agentKey,
      error: r.error,
      resultUrl: r.resultUrl,
      resultNote: r.resultNote,
      canCancel: cancellable.has(r.id),
      lastProfileUpdateAt: r.kind === 'gbp_profile_update' ? (profileUpdates.get(r.clientAccountId) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
    }
    if (opts.team && r.errorDetail) view.errorDetail = r.errorDetail
    return view
  })
}

/**
 * The client's agent actions: the open ones (waiting, running, failed) first, then the latest 30
 * decided ones, each newest first. Only those the viewer may see (`visible`). RUNNING actions stuck for 15 minutes are failed first.
 */
export async function loadClientActions(
  db: TenantDb,
  clientAccountId: string,
  opts: { team: boolean; visible: Visible; now?: Date },
): Promise<ActionView[]> {
  const now = opts.now ?? new Date()
  await failStaleActions(db, { clientAccountId, ...opts.visible }, now)
  const newestFirst = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
  const [open, decided] = await Promise.all([
    db.agentProposal.findMany({
      where: { clientAccountId, kind: 'ACTION', status: { in: [...OPEN_ACTION_STATUSES] }, ...opts.visible },
      orderBy: newestFirst,
      take: OPEN_ACTIONS_SHOWN,
      select: ACTION_ROW_SELECT,
    }),
    db.agentProposal.findMany({
      where: { clientAccountId, kind: 'ACTION', status: { in: [...DECIDED_ACTION_STATUSES] }, ...opts.visible },
      orderBy: newestFirst,
      take: DECIDED_ACTIONS_SHOWN,
      select: ACTION_ROW_SELECT,
    }),
  ])
  return toActionViews(db, [...open, ...decided] as ActionRow[], { team: opts.team, visible: opts.visible, now })
}

/**
 * One agent action, or null when the viewer may not see it (`visible`), it isn't this agency's or it isn't
 * an action. A stuck RUNNING one is failed first.
 */
export async function loadAgentAction(
  db: TenantDb,
  id: string,
  opts: { team: boolean; visible: Visible; now?: Date },
): Promise<ActionView | null> {
  const now = opts.now ?? new Date()
  const where = { id, kind: 'ACTION' as const, ...opts.visible }
  const found = await db.agentProposal.findFirst({ where, select: { chatId: true } })
  if (!found) return null
  await failStaleActions(db, { chatId: found.chatId }, now)
  const row = await db.agentProposal.findFirst({ where, select: ACTION_ROW_SELECT })
  if (!row) return null
  const [view] = await toActionViews(db, [row as ActionRow], { team: opts.team, visible: opts.visible, now })
  return view ?? null
}

/** The client's latest 50 deliverables the viewer may see (`visible`), newest first. */
export async function loadClientDeliverables(db: TenantDb, clientAccountId: string, visible: Visible): Promise<DeliverableView[]> {
  const rows = await db.agentDeliverable.findMany({
    where: { clientAccountId, ...visible },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 50,
    select: DELIVERABLE_SELECT,
  })
  return toDeliverableViews(db, rows as DeliverableRow[])
}

type UsageRow = {
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  costUsd: number | null
  numTurns: number | null
  startedAt: Date | null
  finishedAt: Date | null
}

/** A reply's usage for the screen; null when the run recorded none. The cost is decided here, on the server. */
export function toUsageView(r: UsageRow, showCost: boolean): ReplyUsageView | null {
  if (r.inputTokens === null && r.outputTokens === null && r.cacheWriteTokens === null && r.cacheReadTokens === null) return null
  const inputTokens = r.inputTokens ?? 0
  const outputTokens = r.outputTokens ?? 0
  const cacheWrites = r.cacheWriteTokens ?? 0
  const view: ReplyUsageView = {
    tokens: newTokens({ inputTokens, outputTokens, cacheWriteTokens: cacheWrites }),
    cacheReads: r.cacheReadTokens ?? 0,
    inputTokens,
    outputTokens,
    cacheWrites,
    steps: r.numTurns,
    seconds: r.startedAt && r.finishedAt ? Math.max(0, Math.round((r.finishedAt.getTime() - r.startedAt.getTime()) / 1000)) : null,
  }
  if (showCost && r.costUsd !== null) view.costUsd = r.costUsd
  return view
}

/**
 * One chat as the chat panel shows it to this viewer, or null when they may not see it or it isn't this
 * agency's. The team also gets each reply's cost and each failed action's raw `errorDetail`. Agent
 * actions RUNNING for 15 minutes are failed first.
 */
export async function loadChatView(db: TenantDb, chatId: string, me: PortalContext): Promise<ChatView | null> {
  const team = me.viewer === 'team'
  const visible = visibleWork(me)
  const chat = await db.agentChat.findFirst({
    where: { id: chatId, ...visible },
    select: { id: true, title: true, agentKey: true, access: true, clientAccountId: true, updatedAt: true },
  })
  if (!chat) return null
  const now = new Date()
  await failStaleActions(db, { chatId }, now)

  const rows = await db.agentChatMessage.findMany({
    where: { chatId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MESSAGES_SHOWN,
    select: { id: true, role: true, content: true, status: true, error: true, toolEvents: true,
      createdAt: true,
      startedAt: true,
      finishedAt: true,
      inputTokens: true,
      outputTokens: true,
      cacheReadTokens: true,
      cacheWriteTokens: true,
      costUsd: true,
      numTurns: true,
      largeFiles: true,
    },
  })
  rows.reverse()
  const replyIds = rows.filter((m) => m.role === 'ASSISTANT').map((m) => m.id)

  const [files, deliverables, proposals, client] = await Promise.all([
    replyIds.length
      ? db.agentFile.findMany({
          where: { chatId, messageId: { in: replyIds } },
          select: { id: true, name: true, size: true, messageId: true },
          orderBy: { createdAt: 'asc' },
        })
      : Promise.resolve([] as { id: string; name: string; size: number; messageId: string }[]),
    replyIds.length
      ? db.agentDeliverable.findMany({
          where: { chatId, messageId: { in: replyIds }, ...visible },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: DELIVERABLE_SELECT,
        })
      : Promise.resolve([]),
    replyIds.length
      ? db.agentProposal.findMany({
          where: { chatId, messageId: { in: replyIds }, ...visible },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          // Brain and task suggestions read id, kind, payload, status, client and reply; actions read all of it.
          select: ACTION_ROW_SELECT,
        })
      : Promise.resolve([]),
    chat.clientAccountId
      ? db.clientAccount.findFirst({ where: { id: chat.clientAccountId }, select: { brain: true } })
      : Promise.resolve(null),
  ])
  const proposalRows = proposals as (ProposalRow & ActionRow)[]
  const suggestions = proposalRows.filter((p): p is ProposalRow & ActionRow & { kind: 'BRAIN_UPDATE' | 'TASK' } => p.kind !== 'ACTION')
  const actionRows = proposalRows.filter((p) => p.kind === 'ACTION')
  const [deliverableViews, actionViews] = await Promise.all([
    toDeliverableViews(db, deliverables as DeliverableRow[]),
    toActionViews(db, actionRows, { team, visible, now }),
  ])
  const deliverableMessage = new Map((deliverables as DeliverableRow[]).map((d) => [d.id, d.messageId]))
  const actionMessage = new Map(actionRows.map((a) => [a.id, a.messageId]))

  const messages: ChatMessageView[] = rows.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    status: m.status,
    error: m.error,
    statusLines: stringList(m.toolEvents),
    createdAt: m.createdAt.toISOString(),
    files: files.filter((f) => f.messageId === m.id).map(({ id, name, size }) => ({ id, name, size })),
    largeFiles: m.role === 'ASSISTANT' ? toLargeFileViews(m.largeFiles, m.finishedAt, now) : [],
    deliverables: deliverableViews.filter((d) => deliverableMessage.get(d.id) === m.id),
    proposals: suggestions.filter((p) => p.messageId === m.id).map(toProposalView),
    actions: actionViews.filter((a) => actionMessage.get(a.id) === m.id),
    usage: m.role === 'ASSISTANT' ? toUsageView(m, team) : null,
  }))

  const agentKey = chat.agentKey as AgentKey
  return {
    chat: toChatSummary(chat),
    messages,
    running: rows.some((m) => m.status === 'QUEUED' || m.status === 'RUNNING'),
    access: chat.access,
    canWrite: canWriteInChat(me, chat.access),
    canAct: me.canWrite,
    missingBrain:
      chat.clientAccountId && agentKey in AGENT_LABELS ? missingForAgent(client?.brain ?? null, agentKey).map((m) => m.label) : [],
  }
}
