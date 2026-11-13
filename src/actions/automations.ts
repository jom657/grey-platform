'use server'

import { clientHasFeature, featureClientWhere } from '@/lib/agencies/features'
import { automationFeature } from '@/lib/agencies/constants'
import { scopedFeatures } from '@/lib/agencies/features'
import { clientScopeWhere, getAgencyScope } from '@/lib/agencies/scope'
import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { computeNextRun, isValidCronExpr } from '@/lib/agents/skills/scheduler'
import { ensureClientRequestsSubproject } from '@/lib/client-tickets/ensure-subproject'
import { sendSystemMessageToProject } from '@/lib/whatsapp/agent-send'
import { formatLeadDigest } from '@/lib/automations/lead-digest'
import { BLOG_AUTOMATION_KEY } from '@/lib/blog/constants'
import { HIGHLIGHTS_KEY } from '@/lib/highlights/constants'
import { Prisma } from '@prisma/client'
import type { MentionStatus } from '@prisma/client'

const startOfToday = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

export async function listAutomations() {
  await requireAdminOrManager()
  const enabled = await scopedFeatures(await getAgencyScope())
  const rows = (await prisma.automation.findMany({ orderBy: { createdAt: 'asc' } })).filter(
    (a) => enabled === null || enabled.includes(automationFeature(a.key)),
  )
  const today = startOfToday()
  return Promise.all(
    rows.map(async (a) => {
      const newToday = await prisma.forumMention.count({
        where: {
          status: 'NEW',
          foundAt: { gte: today },
          clientAccount: { automationClients: { some: { automationId: a.id, enabled: true } } },
        },
      })
      return { ...a, newToday }
    }),
  )
}

export async function getAutomation(key: string) {
  await requireAdminOrManager()
  return prisma.automation.findUnique({
    where: { key },
    include: {
      skill: {
        select: { id: true, name: true, displayName: true, promptTemplate: true, claudeCodeSkillName: true },
      },
      _count: { select: { clients: true } },
    },
  })
}

// Edit the instructions the agent follows. For automations on the generic
// sidecar runner, the linked skill's promptTemplate IS the whole logic — so
// this is the single place to control what the automation does.
export async function updateAutomationInstructions(automationId: string, promptTemplate: string) {
  await requireAdminOrManager()
  const automation = await prisma.automation.findUniqueOrThrow({
    where: { id: automationId },
    select: { skillId: true, key: true },
  })
  // Blog & Social's process is code-owned (seeded); its editable part is the house rules.
  if (automation.key === BLOG_AUTOMATION_KEY) {
    return { ok: false, error: 'Blog & Social instructions are managed by MagnetOS. Edit the House rules instead.' }
  }
  await prisma.skill.update({
    where: { id: automation.skillId },
    data: { promptTemplate },
  })
  revalidatePath('/automations')
  return { ok: true }
}

export async function toggleAutomation(id: string, enabled: boolean) {
  await requireAdminOrManager()
  const a = await prisma.automation.findUniqueOrThrow({ where: { id } })
  await prisma.automation.update({
    where: { id },
    // On enable, (re)compute nextRunAt so we don't fire a backlog.
    data: { enabled, ...(enabled ? { nextRunAt: computeNextRun(a.cronExpr) } : {}) },
  })
  revalidatePath('/automations')
  return { ok: true }
}

export async function updateAutomationSettings(
  id: string,
  data: {
    cronExpr?: string
    digestChannel?: string | null
    input?: Record<string, unknown>
    // null = whole Brain (default). { sections } narrows injected context.
    contextProfile?: { sections: string[] } | null
  },
) {
  await requireAdminOrManager()
  if (data.cronExpr && !isValidCronExpr(data.cronExpr)) {
    return { ok: false, error: `Invalid cron expression: "${data.cronExpr}"` }
  }
  await prisma.automation.update({
    where: { id },
    data: {
      ...(data.cronExpr ? { cronExpr: data.cronExpr, nextRunAt: computeNextRun(data.cronExpr) } : {}),
      ...(data.digestChannel !== undefined ? { digestChannel: data.digestChannel } : {}),
      ...(data.input !== undefined ? { input: data.input as Prisma.InputJsonValue } : {}),
      ...(data.contextProfile !== undefined
        ? {
            contextProfile:
              data.contextProfile === null
                ? Prisma.DbNull
                : (data.contextProfile as Prisma.InputJsonValue),
          }
        : {}),
    },
  })
  revalidatePath('/automations')
  return { ok: true }
}

export async function setAutomationClientEnrollment(
  automationId: string,
  clientAccountId: string,
  enabled: boolean,
) {
  await requireAdminOrManager()
  if (enabled) {
    const automation = await prisma.automation.findUnique({ where: { id: automationId }, select: { key: true } })
    if (automation && !(await clientHasFeature(clientAccountId, automationFeature(automation.key)))) {
      return { ok: false, error: "This isn't turned on for this client's agency." }
    }
  }
  await prisma.automationClient.upsert({
    where: { automationId_clientAccountId: { automationId, clientAccountId } },
    create: { automationId, clientAccountId, enabled },
    update: { enabled },
  })
  revalidatePath('/automations')
  return { ok: true }
}

export async function listAutomationClients(automationId: string) {
  await requireAdminOrManager()
  // Enrollments first so we can also surface clients that were enrolled and have
  // since been cancelled (otherwise they'd vanish and look silently "un-enrolled").
  const enrollments = await prisma.automationClient.findMany({
    where: { automationId },
    select: { clientAccountId: true, enabled: true, whatsappDigest: true, discordDigest: true },
  })
  const enrolledIds = enrollments.map((e) => e.clientAccountId)
  const { activeRunsByClient } = await import('@/lib/automations/run-client')
  const [running, automation] = await Promise.all([
    activeRunsByClient(automationId),
    prisma.automation.findUnique({ where: { id: automationId }, select: { key: true } }),
  ])
  // Monthly Highlights needs a linked analytics client instead of AI Context;
  // `hasContext` then means "can enroll / run" (the panel words it per key).
  const needsAnalytics = automation?.key === HIGHLIGHTS_KEY
  const clients = await prisma.clientAccount.findMany({
    where: {
      AND: [
        clientScopeWhere(await getAgencyScope()),
        automation ? featureClientWhere(automationFeature(automation.key)) : {},
        { OR: [{ status: 'ACTIVE' }, { id: { in: enrolledIds } }] },
      ],
    },
    select: {
      id: true,
      businessName: true,
      aiContext: true,
      magnetClientId: true,
      status: true,
      project: { select: { whatsappGroup: { select: { name: true } } } },
    },
    orderBy: { businessName: 'asc' },
  })
  const enrollMap = new Map(enrollments.map((e) => [e.clientAccountId, e]))
  return clients.map((c) => {
    const en = enrollMap.get(c.id)
    const waGroup = c.project?.whatsappGroup
    return {
      id: c.id,
      businessName: c.businessName,
      hasContext: needsAnalytics
        ? c.magnetClientId != null
        : !!c.aiContext && c.aiContext.trim().length > 0,
      enrolled: en?.enabled ?? false,
      whatsappDigest: en?.whatsappDigest ?? false,
      // Discord digest is ON by default (opt-out) — a client with no enrollment
      // row yet still shows the toggle as on.
      discordDigest: en?.discordDigest ?? true,
      hasWhatsapp: !!waGroup,
      whatsappGroupName: waGroup?.name ?? null,
      // Cancelled clients never run — surfaced in a separate excluded section.
      cancelled: c.status === 'ARCHIVED',
      // Set while a run for this client is in progress (started from any page or the schedule).
      runningSince: running.get(c.id) ?? null,
    }
  })
}

// Toggle the per-client WhatsApp lead-digest opt-in. Independent of enrollment
// (creates the join row with enabled=false if it doesn't exist yet).
export async function setClientWhatsappDigest(
  automationId: string,
  clientAccountId: string,
  enabled: boolean,
) {
  await requireAdminOrManager()
  await prisma.automationClient.upsert({
    where: { automationId_clientAccountId: { automationId, clientAccountId } },
    create: { automationId, clientAccountId, whatsappDigest: enabled, enabled: false },
    update: { whatsappDigest: enabled },
  })
  revalidatePath('/automations')
  return { ok: true }
}

// Toggle the per-client Discord digest opt-in (the Discord analogue of
// setClientWhatsappDigest — used by Website Monthly Maintenance). Independent of
// enrollment; no-op at send time when the automation has no digestChannel.
export async function setClientDiscordDigest(
  automationId: string,
  clientAccountId: string,
  enabled: boolean,
) {
  await requireAdminOrManager()
  await prisma.automationClient.upsert({
    where: { automationId_clientAccountId: { automationId, clientAccountId } },
    create: { automationId, clientAccountId, discordDigest: enabled, enabled: false },
    update: { discordDigest: enabled },
  })
  revalidatePath('/automations')
  return { ok: true }
}

export async function listMentions(
  _automationId: string,
  filters: { status?: MentionStatus; clientAccountId?: string; platform?: string } = {},
) {
  await requireAdminOrManager()
  // The Results inbox surfaces every forum mention this automation has found —
  // including from clients run manually via "Run now" (which ignores
  // enrollment). ForumMention rows are produced only by this automation and
  // carry no per-automation FK, so we scope by the mention filters alone
  // rather than by enrollment (which would hide non-enrolled, manually-run
  // clients — the exact case that produced "Nothing here" despite saved rows).
  return prisma.forumMention.findMany({
    where: {
      status: filters.status,
      platform: filters.platform,
      clientAccountId: filters.clientAccountId,
    },
    orderBy: { foundAt: 'desc' },
    take: 200,
    include: { clientAccount: { select: { id: true, businessName: true } } },
  })
}

// Aggregate stats for the automation hero + top-tab badges. Mention counts are
// global (ForumMention rows are produced only by this automation); enrollment
// is scoped to it.
export async function getAutomationStats(_automationId: string) {
  await requireAdminOrManager()
  const [newMentions, engagedMentions, enrolledClients, totalClients] = await Promise.all([
    prisma.forumMention.count({ where: { status: 'NEW' } }),
    prisma.forumMention.count({ where: { status: 'ENGAGED' } }),
    prisma.automationClient.count({ where: { automationId: _automationId, enabled: true } }),
    prisma.clientAccount.count({ where: { status: 'ACTIVE' } }),
  ])
  return { newMentions, engagedMentions, enrolledClients, totalClients }
}

// Per-status counts for the Results segmented control, respecting the active
// client/platform filter so the badge numbers match what the list shows.
export async function getMentionCounts(
  _automationId: string,
  filters: { clientAccountId?: string; platform?: string } = {},
) {
  await requireAdminOrManager()
  const base = { clientAccountId: filters.clientAccountId, platform: filters.platform }
  const [NEW, ENGAGED, DISMISSED] = await Promise.all([
    prisma.forumMention.count({ where: { ...base, status: 'NEW' } }),
    prisma.forumMention.count({ where: { ...base, status: 'ENGAGED' } }),
    prisma.forumMention.count({ where: { ...base, status: 'DISMISSED' } }),
  ])
  return { NEW, ENGAGED, DISMISSED }
}

// Distinct clients that have at least one mention, with counts — powers the
// Results client filter dropdown. Scales cleanly as mention volume grows.
export async function listMentionClients(_automationId: string) {
  await requireAdminOrManager()
  const grouped = await prisma.forumMention.groupBy({
    by: ['clientAccountId'],
    _count: { _all: true },
  })
  if (grouped.length === 0) return [] as { id: string; businessName: string; count: number }[]
  const names = await prisma.clientAccount.findMany({
    where: { id: { in: grouped.map((g) => g.clientAccountId) } },
    select: { id: true, businessName: true },
  })
  const nameMap = new Map(names.map((n) => [n.id, n.businessName]))
  return grouped
    .map((g) => ({
      id: g.clientAccountId,
      businessName: nameMap.get(g.clientAccountId) ?? 'Unknown',
      count: g._count._all,
    }))
    .sort((a, b) => b.count - a.count)
}

// Per-client rollup for the Results "By client" view: status counts +
// last-found time for every client that has any mention (optionally scoped to
// a platform). Built on groupBy so it scales to very large mention volumes.
export async function listMentionClientBreakdown(
  _automationId: string,
  filters: { platform?: string } = {},
) {
  await requireAdminOrManager()
  const where = { platform: filters.platform || undefined }
  const [byStatus, byClient] = await Promise.all([
    prisma.forumMention.groupBy({ by: ['clientAccountId', 'status'], where, _count: { _all: true } }),
    prisma.forumMention.groupBy({
      by: ['clientAccountId'],
      where,
      _count: { _all: true },
      _max: { foundAt: true },
    }),
  ])
  const ids = byClient.map((g) => g.clientAccountId)
  const nameRows = ids.length
    ? await prisma.clientAccount.findMany({
        where: { id: { in: ids } },
        select: { id: true, businessName: true },
      })
    : []
  const nameMap = new Map(nameRows.map((n) => [n.id, n.businessName]))
  const statusMap = new Map<string, { NEW: number; ENGAGED: number; DISMISSED: number }>()
  for (const g of byStatus) {
    const cur = statusMap.get(g.clientAccountId) ?? { NEW: 0, ENGAGED: 0, DISMISSED: 0 }
    cur[g.status as 'NEW' | 'ENGAGED' | 'DISMISSED'] = g._count._all
    statusMap.set(g.clientAccountId, cur)
  }
  return byClient
    .map((g) => {
      const s = statusMap.get(g.clientAccountId) ?? { NEW: 0, ENGAGED: 0, DISMISSED: 0 }
      return {
        id: g.clientAccountId,
        businessName: nameMap.get(g.clientAccountId) ?? 'Unknown',
        NEW: s.NEW,
        ENGAGED: s.ENGAGED,
        DISMISSED: s.DISMISSED,
        total: g._count._all,
        lastFoundAt: g._max.foundAt,
      }
    })
    .sort((a, b) => b.NEW - a.NEW || b.total - a.total)
}

// Server-paginated mention list with optional server-side search — the flat
// "All threads" / drilled-client view. Returns the page rows + the total for
// that filter so the UI can page through 100k+ rows without loading them all.
export async function listMentionsPage(
  _automationId: string,
  filters: {
    status: MentionStatus
    platform?: string
    clientAccountId?: string
    search?: string
    skip?: number
    take?: number
  },
) {
  await requireAdminOrManager()
  const search = filters.search?.trim()
  const where: Prisma.ForumMentionWhereInput = {
    status: filters.status,
    platform: filters.platform || undefined,
    clientAccountId: filters.clientAccountId || undefined,
    ...(search
      ? {
          OR: [
            { snippet: { contains: search, mode: 'insensitive' } },
            { service: { contains: search, mode: 'insensitive' } },
            { city: { contains: search, mode: 'insensitive' } },
            { clientAccount: { businessName: { contains: search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  }
  const take = Math.min(filters.take ?? 20, 50)
  const [rows, total] = await Promise.all([
    prisma.forumMention.findMany({
      where,
      orderBy: { foundAt: 'desc' },
      skip: filters.skip ?? 0,
      take,
      include: { clientAccount: { select: { id: true, businessName: true } } },
    }),
    prisma.forumMention.count({ where }),
  ])
  return { rows, total }
}

// Recent runs for one client under this automation's skill — powers the
// per-client logs panel on the Clients tab.
export async function listClientRuns(automationId: string, clientAccountId: string) {
  await requireAdminOrManager()
  const automation = await prisma.automation.findUniqueOrThrow({
    where: { id: automationId },
    select: { skillId: true },
  })
  return prisma.skillRun.findMany({
    where: { clientAccountId, skillId: automation.skillId },
    orderBy: { queuedAt: 'desc' },
    take: 5,
    select: { id: true, status: true, error: true, output: true, queuedAt: true, durationMs: true },
  })
}

// Powers the drilled-client "Send unsent to WhatsApp" button: whether the
// client has a linked WA group + how many NEW threads haven't been sent yet.
export async function getClientWhatsappSendState(clientAccountId: string) {
  await requireAdminOrManager()
  const [client, unsentCount] = await Promise.all([
    prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: { project: { select: { whatsappGroup: { select: { name: true } } } } },
    }),
    prisma.forumMention.count({
      where: { clientAccountId, status: 'NEW', whatsappSentAt: null },
    }),
  ])
  const group = client?.project?.whatsappGroup
  return { hasWhatsapp: !!group, groupName: group?.name ?? null, unsentCount }
}

// Manually send every NEW, not-yet-sent thread for a client to its WhatsApp
// group as one digest, then stamp them sent. Used by the bulk-send button.
export async function sendClientMentionsToWhatsapp(clientAccountId: string) {
  await requireAdminOrManager()
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      businessName: true,
      project: { select: { id: true, whatsappGroup: { select: { name: true } } } },
    },
  })
  const projectId = client?.project?.id
  const group = client?.project?.whatsappGroup
  if (!projectId || !group) {
    return { ok: false, message: 'This client has no linked WhatsApp group.' }
  }
  const mentions = await prisma.forumMention.findMany({
    where: { clientAccountId, status: 'NEW', whatsappSentAt: null },
    orderBy: { foundAt: 'desc' },
    select: { id: true, snippet: true, threadUrl: true, platform: true },
  })
  if (mentions.length === 0) return { ok: true, message: 'No unsent leads to send.' }

  const body = formatLeadDigest(client.businessName, mentions)
  const res = await sendSystemMessageToProject({ projectId, body })
  if (!res.ok) return { ok: false, message: res.error }

  await prisma.forumMention.updateMany({
    where: { id: { in: mentions.map((m) => m.id) } },
    data: { whatsappSentAt: new Date() },
  })
  revalidatePath('/automations')
  return {
    ok: true,
    message: `Sent ${mentions.length} lead${mentions.length === 1 ? '' : 's'} to ${group.name}.`,
  }
}

// Manually run the automation's skill for ONE client, right now — ignores
// enrollment + enabled + schedule. Used by the "Run" button on the Clients tab.
// Starts the run and returns at once (runs take minutes); the tab polls
// listAutomationClients / listClientRuns until it's done.
export async function startAutomationClientRun(automationId: string, clientAccountId: string) {
  await requireAdminOrManager()
  const { startAutomationForClient } = await import('@/lib/automations/run-client')
  return startAutomationForClient(automationId, clientAccountId)
}

export async function setMentionStatus(mentionId: string, status: MentionStatus) {
  await requireAdminOrManager()
  await prisma.forumMention.update({
    where: { id: mentionId },
    data: { status, ...(status === 'ENGAGED' ? { respondedAt: new Date() } : {}) },
  })
  revalidatePath('/automations')
  return { ok: true }
}

export async function createTaskFromMention(mentionId: string) {
  const { userId } = await requireAdminOrManager()
  const m = await prisma.forumMention.findUniqueOrThrow({
    where: { id: mentionId },
    include: { clientAccount: { select: { id: true, businessName: true, project: { select: { id: true } } } } },
  })
  const projectId = m.clientAccount.project?.id
  if (!projectId) return { ok: false, error: 'This client has no linked project.' }
  // Forum-thread tasks land in the project's "Client Requests" board (New
  // column), lazy-created on first use — a predictable bucket rather than
  // whichever subproject happens to sit at position 0.
  const { subprojectId, newColumnId } = await ensureClientRequestsSubproject(projectId)
  const task = await prisma.task.create({
    data: {
      title: `${m.clientAccount.businessName} — forum thread to review`,
      description: `${m.platform} · ${m.threadUrl}\n\n> ${m.snippet}`,
      projectId,
      subprojectId,
      columnId: newColumnId,
      priority: 'MEDIUM',
      position: 0,
      creatorId: userId,
    },
  })
  await prisma.forumMention.update({ where: { id: mentionId }, data: { taskId: task.id } })
  revalidatePath('/automations')
  return { ok: true, taskId: task.id }
}

// Generic run history for an automation's detail page ("Runs" tab). Keyset
// pagination, newest first, joined to the client name + linked project.
export async function listAutomationRuns(
  automationId: string,
  opts?: { cursor?: string; limit?: number },
) {
  await requireAdminOrManager()
  const limit = opts?.limit ?? 20
  const rows = await prisma.skillRun.findMany({
    where: { automationId },
    orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(opts?.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    select: {
      id: true,
      status: true,
      error: true,
      output: true,
      queuedAt: true,
      durationMs: true,
      clientAccount: {
        select: { id: true, businessName: true, project: { select: { id: true } } },
      },
    },
  })
  const hasMore = rows.length > limit
  return { runs: hasMore ? rows.slice(0, limit) : rows, hasMore }
}
