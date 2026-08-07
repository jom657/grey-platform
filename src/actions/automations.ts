'use server'

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { computeNextRun, isValidCronExpr } from '@/lib/agents/skills/scheduler'
import type { MentionStatus, Prisma } from '@prisma/client'

const startOfToday = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

export async function listAutomations() {
  await requireAdminOrManager()
  const rows = await prisma.automation.findMany({ orderBy: { createdAt: 'asc' } })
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
    select: { skillId: true },
  })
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
  data: { cronExpr?: string; digestChannel?: string | null; input?: Record<string, unknown> },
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
  const [clients, enrollments] = await Promise.all([
    prisma.clientAccount.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, businessName: true, aiContext: true },
      orderBy: { businessName: 'asc' },
    }),
    prisma.automationClient.findMany({ where: { automationId }, select: { clientAccountId: true, enabled: true } }),
  ])
  const enrolledMap = new Map(enrollments.map((e) => [e.clientAccountId, e.enabled]))
  return clients.map((c) => ({
    id: c.id,
    businessName: c.businessName,
    hasContext: !!c.aiContext && c.aiContext.trim().length > 0,
    enrolled: enrolledMap.get(c.id) ?? false,
  }))
}

export async function listMentions(
  automationId: string,
  filters: { status?: MentionStatus; clientAccountId?: string; platform?: string } = {},
) {
  await requireAdminOrManager()
  return prisma.forumMention.findMany({
    where: {
      status: filters.status,
      platform: filters.platform,
      clientAccountId: filters.clientAccountId,
      clientAccount: { automationClients: { some: { automationId, enabled: true } } },
    },
    orderBy: { foundAt: 'desc' },
    take: 200,
    include: { clientAccount: { select: { id: true, businessName: true } } },
  })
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

// Manually run the automation's skill for ONE client, right now — ignores
// enrollment + enabled + schedule. Used by the "Run" button on the Clients tab.
export async function runAutomationClientNow(automationId: string, clientAccountId: string) {
  await requireAdminOrManager()
  const automation = await prisma.automation.findUniqueOrThrow({
    where: { id: automationId },
    select: { skillId: true, input: true, skill: { select: { name: true } } },
  })
  const client = await prisma.clientAccount.findUniqueOrThrow({
    where: { id: clientAccountId },
    select: { businessName: true, aiContext: true },
  })
  if (!client.aiContext || !client.aiContext.trim()) {
    return { ok: false, message: 'This client has no AI Context to run against.' }
  }
  // Dynamic import keeps the heavy executor chain out of this module's load path.
  const { runClientOnce } = await import('@/lib/automations/scheduler')
  const r = await runClientOnce({
    skillId: automation.skillId,
    skillName: automation.skill.name,
    baseInput: (automation.input ?? {}) as Record<string, unknown>,
    clientAccountId,
    clientName: client.businessName,
  })
  revalidatePath('/automations')
  return { ok: r.ok, message: r.summary }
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
  const subproject = await prisma.subproject.findFirst({
    where: { projectId },
    orderBy: { position: 'asc' },
    select: { id: true, columns: { orderBy: { position: 'asc' }, take: 1, select: { id: true } } },
  })
  if (!subproject?.columns[0]) return { ok: false, error: 'No board/column to place the task.' }
  const task = await prisma.task.create({
    data: {
      title: `${m.clientAccount.businessName} — forum thread to review`,
      description: `${m.platform} · ${m.threadUrl}\n\n> ${m.snippet}`,
      projectId,
      subprojectId: subproject.id,
      columnId: subproject.columns[0].id,
      priority: 'MEDIUM',
      position: 0,
      creatorId: userId,
    },
  })
  await prisma.forumMention.update({ where: { id: mentionId }, data: { taskId: task.id } })
  revalidatePath('/automations')
  return { ok: true, taskId: task.id }
}
