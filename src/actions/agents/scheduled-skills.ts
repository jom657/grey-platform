'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { computeNextRun, isValidCronExpr } from '@/lib/agents/skills/scheduler'

const createSchema = z.object({
  name: z.string().min(1).max(120),
  skillId: z.string().min(1),
  clientId: z.string().min(1).optional(),
  targetScope: z.enum(['SINGLE_CLIENT', 'ALL_ACTIVE_CLIENTS']).default('SINGLE_CLIENT'),
  postDigest: z.boolean().default(false),
  digestChannel: z.string().optional(),
  cronExpr: z.string().min(1).max(120),
  input: z.record(z.string(), z.unknown()).optional(),
})

export async function listScheduledSkills(skillId?: string) {
  await requireAdminOrManager()
  return prisma.scheduledSkill.findMany({
    where: skillId ? { skillId } : undefined,
    orderBy: { createdAt: 'desc' },
    include: {
      skill: { select: { id: true, name: true, displayName: true } },
      client: { select: { id: true, name: true } },
    },
  })
}

export async function createScheduledSkill(data: z.input<typeof createSchema>) {
  const { userId } = await requireAdminOrManager()
  const parsed = createSchema.parse(data)

  if (!isValidCronExpr(parsed.cronExpr)) {
    return { error: `Invalid cron expression: "${parsed.cronExpr}"` }
  }

  if (parsed.targetScope === 'SINGLE_CLIENT' && !parsed.clientId) {
    return { error: 'A client is required for single-client schedules.' }
  }

  const nextRunAt = computeNextRun(parsed.cronExpr)

  const sched = await prisma.scheduledSkill.create({
    data: {
      name: parsed.name,
      skillId: parsed.skillId,
      clientId: parsed.targetScope === 'ALL_ACTIVE_CLIENTS' ? null : parsed.clientId!,
      targetScope: parsed.targetScope,
      postDigest: parsed.postDigest,
      digestChannel: parsed.digestChannel ?? null,
      cronExpr: parsed.cronExpr,
      input: parsed.input as import('@prisma/client').Prisma.InputJsonValue | undefined,
      nextRunAt,
      createdById: userId,
    },
  })

  revalidatePath(`/agents/skills/${parsed.skillId}/edit`)
  return { schedule: sched }
}

export async function toggleScheduledSkill(id: string, enabled: boolean) {
  await requireAdminOrManager()
  const sched = await prisma.scheduledSkill.findUniqueOrThrow({ where: { id } })
  // When re-enabling after a long pause, recompute nextRunAt so we don't
  // immediately fire a backlog of missed runs.
  const updated = await prisma.scheduledSkill.update({
    where: { id },
    data: {
      enabled,
      ...(enabled
        ? { nextRunAt: computeNextRun(sched.cronExpr) }
        : {}),
    },
  })
  revalidatePath(`/agents/skills/${sched.skillId}/edit`)
  return { schedule: updated }
}

export async function deleteScheduledSkill(id: string) {
  await requireAdminOrManager()
  const sched = await prisma.scheduledSkill.findUniqueOrThrow({ where: { id } })
  await prisma.scheduledSkill.delete({ where: { id } })
  revalidatePath(`/agents/skills/${sched.skillId}/edit`)
  return { success: true }
}
