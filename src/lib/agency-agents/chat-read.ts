// What the agent chat screens read (Plan 5, Task 5): the view types and the loaders behind the
// chat actions. Every loader takes the caller's tenantDb(agencyId), so it only ever sees that
// agency's chats, messages, files and work. File bytes (AgentFile.data) are never selected.
import prisma from '@/lib/prisma'
import { broadcastRunEvent } from '@/lib/agents/skills/run-broadcaster'
import { chatChannel } from '@/lib/agency-agents/chat-events'
import { AGENT_LABELS, missingForAgent } from '@/lib/agency-agents/brain-profile'
import type { RunnableAgentKey } from '@/lib/agency-agents/features'
import { BRAIN_LISTS, BRAIN_SECTIONS } from '@/lib/clients/brain'
import type { TenantDb } from '@/lib/tenant/db'
import { newTokens } from '@/lib/ai-usage/usage'
import { largeFileExpiresAt, storedLargeFiles } from '@/lib/agency-agents/run-files'

export type ChatSummary = {
  id: string
  title: string
  agentKey: RunnableAgentKey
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
  usage: ReplyUsageView | null
}

export type ChatView = {
  chat: ChatSummary
  messages: ChatMessageView[]
  running: boolean
  canWrite: boolean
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
  clientAccountId: string | null
  updatedAt: Date
}): ChatSummary {
  return {
    id: c.id,
    title: c.title,
    // Chats are only created for runnable agents (createAgentChat refuses the others).
    agentKey: c.agentKey as RunnableAgentKey,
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
  kind: 'BRAIN_UPDATE' | 'TASK'
  payload: unknown
  status: string
  clientAccountId: string
  messageId: string | null
  clientAccount: { businessName: string | null } | null
}

function toProposalView(r: ProposalRow): ProposalView {
  return {
    id: r.id,
    kind: r.kind,
    ...describeProposal(r.kind, r.payload),
    clientAccountId: r.clientAccountId,
    clientName: r.clientAccount?.businessName || UNNAMED_CLIENT,
    status: r.status,
  }
}

/** The client's latest 50 deliverables, newest first. */
export async function loadClientDeliverables(db: TenantDb, clientAccountId: string): Promise<DeliverableView[]> {
  const rows = await db.agentDeliverable.findMany({
    where: { clientAccountId },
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

/** One chat as the chat panel shows it, or null when it isn't this agency's. */
export async function loadChatView(db: TenantDb, chatId: string, opts: { canWrite: boolean; showCost: boolean }): Promise<ChatView | null> {
  const chat = await db.agentChat.findFirst({
    where: { id: chatId },
    select: { id: true, title: true, agentKey: true, clientAccountId: true, updatedAt: true },
  })
  if (!chat) return null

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
  const now = new Date()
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
          where: { chatId, messageId: { in: replyIds } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: DELIVERABLE_SELECT,
        })
      : Promise.resolve([]),
    replyIds.length
      ? db.agentProposal.findMany({
          where: { chatId, messageId: { in: replyIds } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            kind: true,
            payload: true,
            status: true,
            clientAccountId: true,
            messageId: true,
            clientAccount: { select: { businessName: true } },
          },
        })
      : Promise.resolve([]),
    chat.clientAccountId
      ? db.clientAccount.findFirst({ where: { id: chat.clientAccountId }, select: { brain: true } })
      : Promise.resolve(null),
  ])
  const deliverableViews = await toDeliverableViews(db, deliverables as DeliverableRow[])
  const deliverableMessage = new Map((deliverables as DeliverableRow[]).map((d) => [d.id, d.messageId]))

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
    proposals: (proposals as ProposalRow[]).filter((p) => p.messageId === m.id).map(toProposalView),
    usage: m.role === 'ASSISTANT' ? toUsageView(m, opts.showCost) : null,
  }))

  const agentKey = chat.agentKey as RunnableAgentKey
  return {
    chat: toChatSummary(chat),
    messages,
    running: rows.some((m) => m.status === 'QUEUED' || m.status === 'RUNNING'),
    canWrite: opts.canWrite,
    missingBrain:
      chat.clientAccountId && agentKey in AGENT_LABELS ? missingForAgent(client?.brain ?? null, agentKey).map((m) => m.label) : [],
  }
}
