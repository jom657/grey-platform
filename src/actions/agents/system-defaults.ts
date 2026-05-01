'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { invalidateSystemDefaultLLMCache } from '@/lib/agents/system-defaults'

export async function getSystemDefaultLLMForAdmin() {
  await requireAdminOrManager()
  const settings = await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton' },
    select: { defaultLlmProvider: true, defaultLlmModel: true },
  })
  return {
    provider: settings.defaultLlmProvider,
    model: settings.defaultLlmModel,
  }
}

const updateSchema = z.object({
  provider: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']),
  model: z.string().min(1).max(200),
})

export async function updateSystemDefaultLLM(input: z.infer<typeof updateSchema>) {
  await requireAdminOrManager()
  const parsed = updateSchema.parse(input)
  await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: { defaultLlmProvider: parsed.provider, defaultLlmModel: parsed.model },
    create: {
      id: 'singleton',
      defaultLlmProvider: parsed.provider,
      defaultLlmModel: parsed.model,
    },
  })
  invalidateSystemDefaultLLMCache()
  revalidatePath('/agents/settings/models')
  return { success: true }
}
