'use server'

import { whiteLabelAgencyId } from '@/lib/whatsapp/group-policy'
import * as React from 'react'
import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { requireProjectMembership } from '@/lib/agents/auth'
import { composeClientUpdate } from '@/lib/agents/client-updates/composer'
import { renderMarkdownToHtml, renderMarkdownToPlainText } from '@/lib/markdown'
import { sendEmail, type SendEmailAttachment } from '@/lib/email'
import { ClientUpdateEmail } from '@/lib/email-templates/client-update/client-update'
import type { DraftPayload, AttachmentRef } from '@/lib/agents/client-updates/types'
import type { Prisma } from '@prisma/client'
import { houseBrandName } from '@/lib/platform/brand'

// Client updates only go to HOUSE clients (white-label is refused below).
const AGENCY_NAME = process.env.AGENCY_NAME ?? houseBrandName()
const AGENCY_LOGO_URL = process.env.AGENCY_LOGO_URL ?? null
const AGENCY_PRIMARY_COLOR = process.env.AGENCY_PRIMARY_COLOR ?? '#0EA5E9'
const IDEMPOTENCY_WINDOW_MS = 30_000
const MAX_GMAIL_ATTACH_BYTES = 25 * 1024 * 1024

export async function draftClientUpdate(
  projectId: string,
  scope?: { since?: Date | null }
): Promise<DraftPayload> {
  const ctx = await requireProjectMembership(projectId)
  return composeClientUpdate({
    clientId: ctx.client.id,
    projectId,
    origin: ctx.origin,
    triggeredById: ctx.userId,
    scope,
  })
}

export interface SendClientUpdateInput {
  projectId: string
  subject: string
  bodyMarkdown: string
  links: { label: string; url: string }[]
  attachmentRefs: AttachmentRef[]
  ccEmails: string[]
  taskBreakdown: Array<{
    taskId: string | null
    taskTitle: string
    category: 'completed' | 'ongoing' | 'issue'
    columnName: string | null
    subtasksDone: number
    subtasksTotal: number
    completedSubtaskTitles: string[]
    statementHtml?: string
    issueLine?: string
  }>
  scopeSince: Date | null
  skillsUsed: string[]
}

export interface SendClientUpdateResult {
  id: string
  idempotent: boolean
}

export async function sendClientUpdate(
  input: SendClientUpdateInput
): Promise<SendClientUpdateResult> {
  const ctx = await requireProjectMembership(input.projectId)
  const { client, userId } = ctx

  if (await whiteLabelAgencyId(input.projectId)) {
    throw new Error("White label client: updates can't be sent from here")
  }
  if (!client.contactEmail) {
    throw new Error('Client has no contact email — set it in client settings.')
  }
  if (!input.subject.trim() || !input.bodyMarkdown.trim()) {
    throw new Error('Subject and body are required.')
  }
  if (input.taskBreakdown.length === 0) {
    throw new Error('At least one task must be included.')
  }

  // Soft idempotency: if a SENT row was created for this project within
  // the last IDEMPOTENCY_WINDOW_MS, return it instead of re-sending.
  const recent = await prisma.clientUpdate.findFirst({
    where: { projectId: input.projectId, status: 'SENT' },
    orderBy: { sentAt: 'desc' },
  })
  if (recent && recent.sentAt && Date.now() - recent.sentAt.getTime() < IDEMPOTENCY_WINDOW_MS) {
    return { id: recent.id, idempotent: true }
  }

  // Resolve attachments
  const ids = input.attachmentRefs.map((r) => r.attachmentId)
  const attachments = ids.length
    ? await prisma.attachment.findMany({ where: { id: { in: ids } } })
    : []

  const fileRefs = input.attachmentRefs.filter((r) => r.mode === 'file')
  const fileAttachments: SendEmailAttachment[] = []
  for (const ref of fileRefs) {
    const a = attachments.find((x) => x.id === ref.attachmentId)
    if (!a || !a.url) continue
    const bytes = await fetchAttachmentBytes(a.url)
    if (bytes) {
      fileAttachments.push({ filename: a.originalName, mimeType: a.mimeType, bytes })
    }
  }
  const totalFileSize = fileAttachments.reduce((s, a) => s + a.bytes.length, 0)
  if (totalFileSize > MAX_GMAIL_ATTACH_BYTES) {
    throw new Error(
      `Attached files exceed 25MB Gmail limit (${(totalFileSize / 1024 / 1024).toFixed(1)}MB)`
    )
  }

  // Inline attachments (rendered as <img>/link in email body)
  const inlineRefIds = new Set(
    input.attachmentRefs.filter((r) => r.mode === 'inline').map((r) => r.attachmentId)
  )
  const inlineAttachments = attachments
    .filter((a) => inlineRefIds.has(a.id))
    .map((a) => ({
      id: a.id,
      filename: a.originalName,
      mimeType: a.mimeType,
      size: a.size,
      url: a.url ?? '',
    }))

  const bodyHtml = renderMarkdownToHtml(input.bodyMarkdown)
  // Reporter on the email closing — defaults to the AGENCY name (the email
  // is from the agency, not from the individual sending it). Triggering
  // user is tracked in audit log via triggeredById, not in the email body.
  const reporterName = AGENCY_NAME
  const reactEl = React.createElement(ClientUpdateEmail, {
    agencyName: AGENCY_NAME,
    agencyLogoUrl: AGENCY_LOGO_URL,
    agencyPrimaryColor: AGENCY_PRIMARY_COLOR,
    clientName: client.name,
    subject: input.subject,
    bodyHtml,
    completedEntries: input.taskBreakdown
      .filter((t) => t.category === 'completed')
      .map((t) => ({ taskTitle: t.taskTitle, statementHtml: t.statementHtml })),
    ongoingEntries: input.taskBreakdown
      .filter((t) => t.category === 'ongoing')
      .map((t) => ({
        taskTitle: t.taskTitle,
        subtasksDone: t.subtasksDone,
        subtasksTotal: t.subtasksTotal,
        completedSubtaskTitles: t.completedSubtaskTitles,
      })),
    issueEntries: input.taskBreakdown
      .filter((t) => t.category === 'issue')
      .map((t) => ({ taskTitle: t.taskTitle, issueLine: t.issueLine })),
    links: input.links,
    inlineAttachments,
    reporterName,
  })

  // Pre-render HTML for snapshot persistence
  const { render } = await import('@react-email/components')
  const finalHtml = await render(reactEl)
  const finalText = renderMarkdownToPlainText(input.bodyMarkdown)

  try {
    const sent = await sendEmail({
      to: client.contactEmail,
      cc: input.ccEmails.length ? input.ccEmails : undefined,
      subject: input.subject,
      react: reactEl,
      text: finalText,
      attachments: fileAttachments.length ? fileAttachments : undefined,
      // Sent as the project's agency (its Gmail, or the grey account in its name).
      context: { projectId: input.projectId },
    })
    if (!sent.success) {
      throw new Error(sent.error ?? 'Unknown send error')
    }

    const created = await prisma.clientUpdate.create({
      data: {
        clientId: client.id,
        projectId: input.projectId,
        triggeredById: userId,
        channel: 'EMAIL',
        recipientEmail: client.contactEmail,
        ccEmails: input.ccEmails,
        subject: input.subject,
        bodyMarkdown: input.bodyMarkdown,
        bodyHtml: finalHtml,
        links: input.links as unknown as Prisma.InputJsonValue,
        attachmentRefs: input.attachmentRefs as unknown as Prisma.InputJsonValue,
        skillsUsed: input.skillsUsed,
        scopeSince: input.scopeSince,
        status: 'SENT',
        sentAt: new Date(),
        taskLinks: {
          create: input.taskBreakdown.map((t) => ({
            taskId: t.taskId,
            taskTitle: t.taskTitle,
            category: t.category,
            columnName: t.columnName,
            subtasksDone: t.subtasksDone,
            subtasksTotal: t.subtasksTotal,
            completedSubtaskTitles: t.completedSubtaskTitles,
          })),
        },
      },
    })

    // Best-effort activity log entry (don't fail the send if this errors)
    await prisma.activityLog
      .create({
        data: {
          projectId: input.projectId,
          userId,
          type: 'CLIENT_UPDATE_SENT',
          metadata: JSON.stringify({
            clientUpdateId: created.id,
            taskCount: input.taskBreakdown.length,
            recipientEmail: client.contactEmail,
          }),
        },
      })
      .catch((err: unknown) => {
        console.warn('[client-update] activity log write failed:', err)
      })

    revalidatePath(`/projects/${input.projectId}`)
    return { id: created.id, idempotent: false }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err)
    await prisma.clientUpdate
      .create({
        data: {
          clientId: client.id,
          projectId: input.projectId,
          triggeredById: userId,
          channel: 'EMAIL',
          recipientEmail: client.contactEmail,
          ccEmails: input.ccEmails,
          subject: input.subject,
          bodyMarkdown: input.bodyMarkdown,
          bodyHtml: '',
          links: input.links as unknown as Prisma.InputJsonValue,
          attachmentRefs: input.attachmentRefs as unknown as Prisma.InputJsonValue,
          skillsUsed: input.skillsUsed,
          scopeSince: input.scopeSince,
          status: 'FAILED',
          errorMessage,
        },
      })
      .catch((logErr: unknown) => {
        console.error('[client-update] failure log write failed:', logErr)
      })
    throw new Error(errorMessage)
  }
}

// ─── Project AI tab data fetchers ───────────────────────────────────────────

export async function getProjectAiTabData(projectId: string) {
  const ctx = await requireProjectMembership(projectId)
  const { client } = ctx

  const [perClientAgents, globalAgents, skills, lastUpdate, recentUpdates] = await Promise.all([
    prisma.agent.findMany({
      where: { clientId: client.id, enabled: true },
      orderBy: [{ isBuiltIn: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        name: true,
        role: true,
        model: true,
        provider: true,
        isBuiltIn: true,
        avatarEmoji: true,
      },
    }),
    // Global agents are visible to a project ONLY if either:
    //   (a) the agent has NO GlobalAgentProject rows → unrestricted, every project sees it, OR
    //   (b) the agent has at least one row matching the current projectId.
    // Filter via projectAccess relation in a single query.
    prisma.agent.findMany({
      where: {
        clientId: null,
        enabled: true,
        OR: [
          { projectAccess: { none: {} } },
          { projectAccess: { some: { projectId } } },
        ],
      },
      orderBy: [{ name: 'asc' }],
      select: {
        id: true,
        name: true,
        role: true,
        model: true,
        provider: true,
        isBuiltIn: true,
        avatarEmoji: true,
      },
    }),
    prisma.skill.findMany({
      where: {
        enabled: true,
        // Exclude statement-pattern skills — those are composer building blocks,
        // not direct member-runnable.
        NOT: { name: { startsWith: 'client-update-' } },
      },
      orderBy: { displayName: 'asc' },
      select: {
        id: true,
        name: true,
        displayName: true,
        description: true,
        skillType: true,
      },
    }),
    prisma.clientUpdate.findFirst({
      where: { projectId, status: 'SENT' },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true, taskLinks: { select: { id: true } } },
    }),
    prisma.clientUpdate.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: {
        triggeredBy: { select: { name: true, image: true } },
        taskLinks: { select: { category: true, taskTitle: true } },
      },
    }),
  ])

  // Combine per-client + global agents into a single grid for the UI.
  // Members see both; global ones get a "Global" chip via isGlobal flag.
  const agents = [
    ...perClientAgents.map((a) => ({ ...a, isGlobal: false })),
    ...globalAgents.map((a) => ({ ...a, isGlobal: true })),
  ]

  return {
    client: {
      id: client.id,
      name: client.name,
      contactEmail: client.contactEmail,
      ccEmails: client.ccEmails,
    },
    canSendUpdate: !!client.contactEmail && !(await whiteLabelAgencyId(projectId)),
    lastUpdate: lastUpdate
      ? { sentAt: lastUpdate.sentAt, taskCount: lastUpdate.taskLinks.length }
      : null,
    agents,
    skills,
    recentUpdates,
  }
}

export async function getProjectUsageStats(projectId: string) {
  const ctx = await requireProjectMembership(projectId)
  const { client } = ctx
  const monthStart = new Date()
  monthStart.setDate(1)
  monthStart.setHours(0, 0, 0, 0)

  const [msgAgg, runAgg] = await Promise.all([
    prisma.agentMessage.aggregate({
      where: {
        origin: 'PROJECT_TAB',
        conversation: { clientId: client.id },
        createdAt: { gte: monthStart },
      },
      _sum: { inputTokens: true, outputTokens: true, costCents: true },
    }),
    prisma.skillRun.aggregate({
      where: {
        origin: 'PROJECT_TAB',
        clientId: client.id,
        queuedAt: { gte: monthStart },
      },
      _sum: { tokensUsed: true, costCents: true },
    }),
  ])

  const tokens =
    (msgAgg._sum.inputTokens ?? 0) +
    (msgAgg._sum.outputTokens ?? 0) +
    (runAgg._sum.tokensUsed ?? 0)
  const costCents = (msgAgg._sum.costCents ?? 0) + (runAgg._sum.costCents ?? 0)
  return { tokens, costCents, monthStart }
}

/**
 * Look up attachment metadata for a set of IDs that belong to tasks in this
 * project. Used by the Send Client Update modal to render the attachment
 * picker and compute file-attach total size.
 */
export async function getProjectAttachmentMetadata(
  projectId: string,
  attachmentIds: string[],
): Promise<Array<{
  id: string
  filename: string
  mimeType: string
  size: number
  url: string | null
  taskId: string
  taskTitle: string
}>> {
  const ctx = await requireProjectMembership(projectId)
  void ctx
  if (attachmentIds.length === 0) return []
  const rows = await prisma.attachment.findMany({
    where: {
      id: { in: attachmentIds },
      task: { projectId },
    },
    select: {
      id: true,
      originalName: true,
      mimeType: true,
      size: true,
      url: true,
      taskId: true,
      task: { select: { title: true } },
    },
  })
  return rows.map((a) => ({
    id: a.id,
    filename: a.originalName,
    mimeType: a.mimeType,
    size: a.size,
    url: a.url,
    taskId: a.taskId,
    taskTitle: a.task.title,
  }))
}

/**
 * List all attachments across the project's tasks. Used by the modal's
 * "Add from project" picker so members can attach files from tasks the
 * composer didn't suggest.
 */
export async function listProjectAttachments(projectId: string): Promise<
  Array<{
    id: string
    filename: string
    mimeType: string
    size: number
    url: string | null
    taskId: string
    taskTitle: string
  }>
> {
  const ctx = await requireProjectMembership(projectId)
  void ctx
  const rows = await prisma.attachment.findMany({
    where: { task: { projectId } },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: {
      id: true,
      originalName: true,
      mimeType: true,
      size: true,
      url: true,
      taskId: true,
      task: { select: { title: true } },
    },
  })
  return rows.map((a) => ({
    id: a.id,
    filename: a.originalName,
    mimeType: a.mimeType,
    size: a.size,
    url: a.url,
    taskId: a.taskId,
    taskTitle: a.task.title,
  }))
}

// ─── PM-side conversation actions (member-accessible) ──────────────────────

/**
 * Verify the user has project membership AND the conversation belongs to the
 * project's linked client. Throws if either fails.
 */
/**
 * Soft access check for the floating AI button — does not throw when the
 * project has no AI client linked. Returns one of three shapes so the
 * client can render: chat sheet, CTA sheet, or nothing at all.
 */
export async function pmGetFloatingAiState(projectId: string) {
  const session = await auth()
  if (!session?.user?.id) return { status: 'forbidden' as const }
  const userId = session.user.id

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      members: { select: { id: true } },
      clientLinks: { include: { client: { select: { id: true, name: true } } } },
    },
  })
  if (!project) return { status: 'forbidden' as const }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  })
  const role = user?.role ?? ''
  const isAdmin = role === 'ADMIN' || role === 'MANAGER'
  const isMember =
    project.ownerId === userId || project.members.some((m) => m.id === userId)
  if (!isAdmin && !isMember) return { status: 'forbidden' as const }

  if (project.clientLinks.length === 0) {
    return { status: 'unlinked' as const, isAdmin }
  }

  const client = project.clientLinks[0].client
  const builtIn = await prisma.agent.findFirst({
    where: { clientId: client.id, isBuiltIn: true, enabled: true },
    select: { id: true },
  })
  if (!builtIn) {
    return { status: 'unlinked' as const, isAdmin }
  }

  return {
    status: 'ready' as const,
    isAdmin,
    clientName: client.name,
    clientId: client.id,
    agentId: builtIn.id,
  }
}

/**
 * One-shot loader for the in-tab chat sheet. Resolves which conversation
 * to show (explicit id → most recent → fresh create), returns everything
 * `ProjectChatPanel` needs to render. Hidden from admin training origin.
 */
export async function pmLoadAgentChat(params: {
  projectId: string
  agentId: string
  conversationId?: string
}) {
  const { projectId, agentId, conversationId } = params
  const ctx = await requireProjectMembership(projectId)

  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: {
      id: true, name: true, role: true, model: true, provider: true,
      avatarEmoji: true, isBuiltIn: true, clientId: true, enabled: true,
    },
  })
  if (!agent || !agent.enabled) throw new Error('Agent not found')
  if (agent.clientId !== null && agent.clientId !== ctx.client.id) {
    throw new Error('Agent is not available on this project')
  }
  // Global agents may be restricted to specific projects via GlobalAgentProject.
  // If at least one row exists for this agent, only projects in that set can
  // reach it — guard against direct-URL bypass.
  if (agent.clientId === null) {
    const access = await prisma.globalAgentProject.findFirst({
      where: { agentId: agent.id },
      select: { id: true },
    })
    if (access) {
      const allowed = await prisma.globalAgentProject.findFirst({
        where: { agentId: agent.id, projectId },
        select: { id: true },
      })
      if (!allowed) throw new Error('Agent is not available on this project')
    }
  }

  const conversations = await pmListAgentConversations(projectId, agentId)

  let convId: string | null = null
  if (conversationId) {
    try {
      await requireConversationAccess(projectId, conversationId)
      convId = conversationId
    } catch {
      convId = null
    }
  }
  if (!convId && conversations.length > 0) convId = conversations[0].id
  if (!convId) {
    const created = await pmCreateConversation(projectId, agentId)
    convId = created.id
  }

  const conv = await pmGetConversation(projectId, convId)

  return {
    agent: {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      model: agent.model,
      provider: agent.provider,
      avatarEmoji: agent.avatarEmoji,
      isBuiltIn: agent.isBuiltIn,
      isGlobal: agent.clientId === null,
    },
    conversationId: convId,
    messages: conv.messages,
    conversations: conversations.length > 0
      ? conversations
      : [{
          id: convId,
          title: conv.title ?? null,
          summary: conv.summary ?? null,
          updatedAt: conv.updatedAt,
          startedBy: conv.startedBy,
        }],
  }
}

async function requireConversationAccess(projectId: string, conversationId: string) {
  const ctx = await requireProjectMembership(projectId)
  const conv = await prisma.agentConversation.findUnique({
    where: { id: conversationId },
    select: { id: true, clientId: true, origin: true, projectId: true },
  })
  if (!conv) throw new Error('Conversation not found')
  if (conv.clientId !== ctx.client.id) {
    throw new Error('Conversation does not belong to this project')
  }
  // Block PM-side access to admin training conversations even when the
  // client matches. Project chats must be PROJECT_TAB origin and scoped to
  // this project.
  if (conv.origin !== 'PROJECT_TAB' || conv.projectId !== projectId) {
    throw new Error('Conversation does not belong to this project')
  }
  return ctx
}

// PM-tab conversations are walled off from admin training conversations and
// capped at this many newest per (project, agent). Any older PROJECT_TAB
// conversation for the same pair is pruned on creation.
const PM_CONVERSATIONS_PER_AGENT_CAP = 5

export async function pmListAgentConversations(projectId: string, agentId: string) {
  const ctx = await requireProjectMembership(projectId)
  return prisma.agentConversation.findMany({
    where: {
      clientId: ctx.client.id,
      agentId,
      origin: 'PROJECT_TAB',
      projectId,
    },
    orderBy: { updatedAt: 'desc' },
    take: PM_CONVERSATIONS_PER_AGENT_CAP,
    select: {
      id: true,
      title: true,
      summary: true,
      updatedAt: true,
      startedBy: { select: { id: true, name: true, image: true } },
    },
  })
}

export async function pmCreateConversation(projectId: string, agentId: string, title?: string) {
  const ctx = await requireProjectMembership(projectId)
  // Verify agent is reachable from this project: per-client agents must
  // belong to the linked client; global agents (clientId IS NULL) are
  // available everywhere by default but may be restricted to specific
  // projects via GlobalAgentProject.
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: { id: true, clientId: true, enabled: true },
  })
  if (!agent || !agent.enabled) throw new Error('Agent not found')
  if (agent.clientId !== null && agent.clientId !== ctx.client.id) {
    throw new Error('Agent is not available on this project')
  }
  if (agent.clientId === null) {
    const access = await prisma.globalAgentProject.findFirst({
      where: { agentId: agent.id },
      select: { id: true },
    })
    if (access) {
      const allowed = await prisma.globalAgentProject.findFirst({
        where: { agentId: agent.id, projectId },
        select: { id: true },
      })
      if (!allowed) throw new Error('Agent is not available on this project')
    }
  }

  const conv = await prisma.agentConversation.create({
    data: {
      clientId: ctx.client.id,
      agentId,
      origin: 'PROJECT_TAB',
      projectId,
      startedById: ctx.userId,
      title: title ?? null,
    },
    select: { id: true, title: true },
  })

  // Enforce the per-(project, agent) cap so PM chat history doesn't grow
  // unbounded. Keeps the newest CAP rows; deletes the rest. Cascades drop
  // associated AgentMessage / SkillRun rows.
  const overflow = await prisma.agentConversation.findMany({
    where: {
      agentId,
      projectId,
      origin: 'PROJECT_TAB',
    },
    orderBy: { updatedAt: 'desc' },
    skip: PM_CONVERSATIONS_PER_AGENT_CAP,
    select: { id: true },
  })
  if (overflow.length > 0) {
    await prisma.agentConversation.deleteMany({
      where: { id: { in: overflow.map((c) => c.id) } },
    })
  }

  return conv
}

export async function pmGetConversation(projectId: string, conversationId: string) {
  await requireConversationAccess(projectId, conversationId)
  const conv = await prisma.agentConversation.findUniqueOrThrow({
    where: { id: conversationId },
    include: {
      agent: { select: { id: true, name: true, role: true, model: true, provider: true, avatarEmoji: true } },
      startedBy: { select: { id: true, name: true, image: true } },
      messages: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          role: true,
          content: true,
          toolCalls: true,
          toolResults: true,
          createdAt: true,
        },
      },
    },
  })
  return conv
}

export async function listProjectConversations(projectId: string) {
  const ctx = await requireProjectMembership(projectId)
  return prisma.agentConversation.findMany({
    where: {
      clientId: ctx.client.id,
      origin: 'PROJECT_TAB',
      projectId,
    },
    orderBy: { updatedAt: 'desc' },
    take: 10,
    include: { agent: { select: { id: true, name: true, isBuiltIn: true } } },
  })
}

async function fetchAttachmentBytes(url: string): Promise<Buffer | null> {
  try {
    // Allow relative URLs (local-storage attachments) by resolving against APP_URL
    const fullUrl = url.startsWith('http')
      ? url
      : `${process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXTAUTH_URL ?? 'http://localhost:3000'}${url}`
    const res = await fetch(fullUrl)
    if (!res.ok) return null
    const ab = await res.arrayBuffer()
    return Buffer.from(ab)
  } catch {
    return null
  }
}
