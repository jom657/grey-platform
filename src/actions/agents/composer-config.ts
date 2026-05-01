'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import {
  getComposerAgent,
  invalidateComposerAgentCache,
} from '@/lib/agents/client-updates/composer-agent'
import type { Agent } from '@prisma/client'

export async function getComposerAgentForAdmin(): Promise<Agent> {
  await requireAdminOrManager()
  return getComposerAgent()
}

/**
 * List all global agents (clientId IS NULL). Lazy-creates the composer
 * agent on first call so the list is never empty.
 */
export async function listGlobalAgents(): Promise<Agent[]> {
  await requireAdminOrManager()
  // Ensure the composer exists so admins see at least it.
  await getComposerAgent()
  return prisma.agent.findMany({
    where: { clientId: null },
    orderBy: [{ isBuiltIn: 'desc' }, { name: 'asc' }],
  })
}

export async function getGlobalAgent(id: string): Promise<Agent> {
  await requireAdminOrManager()
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id } })
  if (agent.clientId !== null) {
    throw new Error('Not a global agent')
  }
  return agent
}

const updateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  role: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).optional().nullable(),
  avatarEmoji: z.string().max(8).optional(),
  provider: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']),
  model: z.string().min(1).max(200),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(256).max(32000),
  systemPrompt: z.string().min(1).max(10000),
})

export async function updateGlobalAgent(
  agentId: string,
  input: z.infer<typeof updateSchema>
) {
  await requireAdminOrManager()
  const parsed = updateSchema.parse(input)

  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
  if (agent.clientId !== null) {
    throw new Error('Not a global agent')
  }

  await prisma.agent.update({
    where: { id: agentId },
    data: {
      ...parsed,
      description: parsed.description ?? null,
    },
  })
  invalidateComposerAgentCache()
  revalidatePath('/agents/global')
  revalidatePath(`/agents/global/${agentId}/settings`)
  revalidatePath('/agents/settings/composer')
  return { success: true }
}

/** Backwards-compat shim — old route still calls this. Defers to updateGlobalAgent. */
export async function updateComposerAgent(input: z.infer<typeof updateSchema>) {
  const composer = await getComposerAgent()
  return updateGlobalAgent(composer.id, input)
}
