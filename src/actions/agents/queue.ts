'use server'

import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { revalidatePath } from 'next/cache'

export interface QueueStats {
  docIngestion: { waiting: number; active: number; failed: number }
  skillRun: { waiting: number; active: number; failed: number }
  memory: { waiting: number; active: number; failed: number }
}

export async function getQueueStats(): Promise<QueueStats> {
  await requireAdminOrManager()

  try {
    const { docIngestionQueue, skillRunQueue, memoryQueue } = await import('@/lib/agents/queue')
    const [doc, skill, mem] = await Promise.all([
      docIngestionQueue.getJobCounts('waiting', 'active', 'failed'),
      skillRunQueue.getJobCounts('waiting', 'active', 'failed'),
      memoryQueue.getJobCounts('waiting', 'active', 'failed'),
    ])
    return {
      docIngestion: { waiting: doc.waiting ?? 0, active: doc.active ?? 0, failed: doc.failed ?? 0 },
      skillRun: { waiting: skill.waiting ?? 0, active: skill.active ?? 0, failed: skill.failed ?? 0 },
      memory: { waiting: mem.waiting ?? 0, active: mem.active ?? 0, failed: mem.failed ?? 0 },
    }
  } catch {
    // Redis not available — return zeros
    return {
      docIngestion: { waiting: 0, active: 0, failed: 0 },
      skillRun: { waiting: 0, active: 0, failed: 0 },
      memory: { waiting: 0, active: 0, failed: 0 },
    }
  }
}

export async function getSkillRuns(opts?: { limit?: number; status?: string }) {
  await requireAdminOrManager()
  return prisma.skillRun.findMany({
    where: opts?.status ? { status: opts.status as import('@prisma/client').RunStatus } : undefined,
    orderBy: { queuedAt: 'desc' },
    take: opts?.limit ?? 100,
    include: {
      skill: { select: { displayName: true } },
      agent: { select: { name: true, avatarEmoji: true } },
      client: { select: { name: true } },
    },
  })
}

export async function cancelSkillRun(id: string) {
  await requireAdminOrManager()
  const run = await prisma.skillRun.findUniqueOrThrow({ where: { id } })

  if (run.status !== 'QUEUED' && run.status !== 'RUNNING') {
    return { error: 'Can only cancel QUEUED or RUNNING jobs' }
  }

  // Remove from BullMQ if still queued
  if (run.queueJobId) {
    try {
      const { skillRunQueue } = await import('@/lib/agents/queue')
      const job = await skillRunQueue.getJob(run.queueJobId)
      if (job) await job.remove()
    } catch {
      // Redis unavailable — just mark cancelled in DB
    }
  }

  await prisma.skillRun.update({
    where: { id },
    data: { status: 'CANCELLED', completedAt: new Date() },
  })

  revalidatePath('/agents/tasks')
  return { success: true }
}

export async function retrySkillRun(id: string) {
  await requireAdminOrManager()
  const run = await prisma.skillRun.findUniqueOrThrow({ where: { id } })

  if (run.status !== 'FAILED' && run.status !== 'CANCELLED' && run.status !== 'TIMEOUT') {
    return { error: 'Can only retry FAILED, CANCELLED, or TIMEOUT jobs' }
  }

  // Retention resets the input of finished runs older than 180 days to {}; a retry would run with no input.
  if (
    run.input !== null &&
    typeof run.input === 'object' &&
    !Array.isArray(run.input) &&
    Object.keys(run.input).length === 0 &&
    run.queuedAt.getTime() < Date.now() - 180 * 86_400_000
  ) {
    return { error: 'This run is too old to retry: its input was cleared by data retention. Start a new run instead.' }
  }

  const newRun = await prisma.skillRun.create({
    data: {
      clientId: run.clientId,
      agentId: run.agentId,
      conversationId: run.conversationId,
      skillId: run.skillId,
      skillName: run.skillName,
      input: run.input as import('@prisma/client').Prisma.InputJsonValue,
      status: 'QUEUED',
      origin: run.origin,
    },
  })

  try {
    const { skillRunQueue } = await import('@/lib/agents/queue')
    await skillRunQueue.add('execute-skill', { skillRunId: newRun.id }, { jobId: newRun.id })
  } catch {
    const { executeSkill } = await import('@/lib/agents/skills/executor')
    executeSkill(newRun.id).catch((err: Error) =>
      console.error('[queue] retry sync failed:', err.message)
    )
  }

  revalidatePath('/agents/tasks')
  return { success: true, skillRunId: newRun.id }
}
