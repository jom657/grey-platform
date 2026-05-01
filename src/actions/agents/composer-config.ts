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

const updateSchema = z.object({
  provider: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']),
  model: z.string().min(1).max(200),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(256).max(32000),
  systemPrompt: z.string().min(1).max(10000),
})

export async function updateComposerAgent(input: z.infer<typeof updateSchema>) {
  await requireAdminOrManager()
  const parsed = updateSchema.parse(input)

  const agent = await getComposerAgent()
  await prisma.agent.update({
    where: { id: agent.id },
    data: parsed,
  })
  invalidateComposerAgentCache()
  revalidatePath('/agents/settings/composer')
  return { success: true }
}
