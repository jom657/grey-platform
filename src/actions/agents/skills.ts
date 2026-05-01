'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

// A simplified input variable definition stored in inputSchema
export interface SkillVariable {
  name: string
  type: 'string' | 'number' | 'boolean'
  required: boolean
  description?: string
}

const skillSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9_]+$/, 'Lowercase letters, numbers, underscores only'),
  displayName: z.string().min(1).max(120),
  description: z.string().min(1).max(2000),
  skillType: z.enum(['PROMPT_ONLY', 'HTTP']),
  promptTemplate: z.string().optional(),
  httpMethod: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
  httpUrlTemplate: z.string().url().optional().or(z.string().includes('{{').optional()),
  httpHeaders: z.record(z.string(), z.string()).optional(),
  httpBodyTemplate: z.string().optional(),
  inputSchema: z.unknown(), // stored as JSON (array of SkillVariable)
  providerOverride: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']).optional(),
  modelOverride: z.string().optional(),
  maxExecutionMs: z.number().int().min(1000).max(120_000).default(30_000),
})

export async function getSkills() {
  await requireAdminOrManager()
  // Ensure built-in system skills (the generic client-update fallback) exist
  // before listing — otherwise admins visiting an empty skills library wouldn't
  // see them until someone happened to trigger a compose call.
  const { getOrCreateGenericPatternSkill } = await import('@/lib/agents/client-updates/generic-skill')
  await getOrCreateGenericPatternSkill().catch(() => {
    // Non-fatal — skills page will still render, just without the fallback row
  })
  return prisma.skill.findMany({
    where: { enabled: true },
    orderBy: [{ isBuiltIn: 'desc' }, { createdAt: 'asc' }],
    include: { _count: { select: { agentSkills: true, runs: true } } },
  })
}

export async function getSkill(id: string) {
  await requireAdminOrManager()
  return prisma.skill.findUnique({ where: { id } })
}

export async function createSkill(data: z.infer<typeof skillSchema>) {
  const { userId } = await requireAdminOrManager()
  const parsed = skillSchema.parse(data)

  const existing = await prisma.skill.findUnique({ where: { name: parsed.name } })
  if (existing) return { error: `A skill named "${parsed.name}" already exists` }

  const skill = await prisma.skill.create({
    data: {
      ...parsed,
      isBuiltIn: false,
      inputSchema: (parsed.inputSchema as object) ?? [],
      httpHeaders: parsed.httpHeaders ?? {},
      createdById: userId,
    },
  })

  revalidatePath('/agents/skills')
  return { skill }
}

export async function updateSkill(id: string, data: Partial<z.infer<typeof skillSchema>>) {
  await requireAdminOrManager()
  const parsed = skillSchema.partial().parse(data)

  if (parsed.name) {
    const conflict = await prisma.skill.findFirst({ where: { name: parsed.name, NOT: { id } } })
    if (conflict) return { error: `A skill named "${parsed.name}" already exists` }
  }

  const skill = await prisma.skill.update({
    where: { id },
    data: {
      ...parsed,
      inputSchema: parsed.inputSchema !== undefined ? (parsed.inputSchema as object) : undefined,
      httpHeaders: parsed.httpHeaders !== undefined ? parsed.httpHeaders : undefined,
    },
  })

  revalidatePath('/agents/skills')
  return { skill }
}

export async function deleteSkill(id: string) {
  const { role } = await requireAdminOrManager()
  if (role !== 'ADMIN') return { error: 'Only ADMINs can delete skills' }
  await prisma.skill.delete({ where: { id } })
  revalidatePath('/agents/skills')
  return { success: true }
}

// Agent ↔ Skill attachment
export async function getAgentSkills(agentId: string) {
  await requireAdminOrManager()
  return prisma.agentSkill.findMany({
    where: { agentId },
    include: { skill: true },
    orderBy: { skill: { displayName: 'asc' } },
  })
}

export async function attachSkill(agentId: string, skillId: string) {
  await requireAdminOrManager()
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })

  await prisma.agentSkill.upsert({
    where: { agentId_skillId: { agentId, skillId } },
    create: { agentId, skillId, enabled: true },
    update: { enabled: true },
  })

  revalidatePath(`/agents/clients/${agent.clientId}/agents/${agentId}/settings`)
  return { success: true }
}

export async function detachSkill(agentId: string, skillId: string) {
  await requireAdminOrManager()
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })

  await prisma.agentSkill.deleteMany({ where: { agentId, skillId } })

  revalidatePath(`/agents/clients/${agent.clientId}/agents/${agentId}/settings`)
  return { success: true }
}

// Run a skill manually (returns skillRunId for polling)
export async function runSkill(params: {
  skillId: string
  clientId: string
  agentId?: string
  conversationId?: string
  input: Record<string, unknown>
}) {
  await requireAdminOrManager()
  const skill = await prisma.skill.findUniqueOrThrow({ where: { id: params.skillId } })

  const run = await prisma.skillRun.create({
    data: {
      clientId: params.clientId,
      agentId: params.agentId ?? null,
      conversationId: params.conversationId ?? null,
      skillId: params.skillId,
      skillName: skill.name,
      input: params.input as import('@prisma/client').Prisma.InputJsonValue,
      status: 'QUEUED',
    },
  })

  // Queue or run synchronously
  try {
    const { skillRunQueue } = await import('@/lib/agents/queue')
    await skillRunQueue.add('execute-skill', { skillRunId: run.id }, { jobId: run.id })
  } catch {
    const { executeSkill } = await import('@/lib/agents/skills/executor')
    executeSkill(run.id).catch((err: Error) =>
      console.error('[skills] sync run failed:', err.message)
    )
  }

  return { skillRunId: run.id }
}
