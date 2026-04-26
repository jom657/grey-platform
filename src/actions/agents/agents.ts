'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

const agentSchema = z.object({
  name: z.string().min(1).max(100),
  role: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  systemPrompt: z.string().min(1),
  avatarEmoji: z.string().max(8).default('🤖'),
  provider: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']).default('ANTHROPIC'),
  model: z.string().min(1),
  temperature: z.number().min(0).max(2).default(1.0),
  maxTokens: z.number().int().min(256).max(32000).default(4096),
  enableMemory: z.boolean().default(true),
  enableRag: z.boolean().default(true),
  enableToolUse: z.boolean().default(true),
})

export async function getAgents(clientId: string) {
  await requireAdminOrManager()
  return prisma.agent.findMany({
    where: { clientId, enabled: true },
    orderBy: { createdAt: 'asc' },
  })
}

export async function getAgent(id: string) {
  await requireAdminOrManager()
  return prisma.agent.findUnique({
    where: { id },
    include: {
      client: true,
      skills: { include: { skill: true } },
    },
  })
}

export async function createAgent(clientId: string, data: z.infer<typeof agentSchema>) {
  await requireAdminOrManager()
  const parsed = agentSchema.parse(data)

  const agent = await prisma.agent.create({
    data: { ...parsed, clientId },
  })

  revalidatePath(`/agents/clients/${clientId}`)
  return { agent }
}

export async function updateAgent(id: string, data: Partial<z.infer<typeof agentSchema>>) {
  await requireAdminOrManager()
  const parsed = agentSchema.partial().parse(data)

  // Built-in agent: strip prompt fields — they are managed by the system
  const existing = await prisma.agent.findUniqueOrThrow({ where: { id }, select: { isBuiltIn: true } })
  if (existing.isBuiltIn) {
    delete parsed.systemPrompt
    delete parsed.name
    delete parsed.role
  }

  const agent = await prisma.agent.update({ where: { id }, data: parsed })

  revalidatePath(`/agents/clients/${agent.clientId}`)
  revalidatePath(`/agents/clients/${agent.clientId}/agents/${id}`)
  return { agent }
}

export async function deleteAgent(id: string) {
  const { role } = await requireAdminOrManager()
  if (role !== 'ADMIN') return { error: 'Only ADMINs can delete agents' }

  const agent = await prisma.agent.findUniqueOrThrow({ where: { id } })
  await prisma.agent.delete({ where: { id } })
  revalidatePath(`/agents/clients/${agent.clientId}`)
  return { success: true }
}
