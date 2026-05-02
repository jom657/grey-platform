'use server'

import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { revalidatePath } from 'next/cache'
import { ASSISTANT_SYSTEM_PROMPT } from '@/lib/agents/assistant-prompt'

export async function getOrCreateClientAssistant(clientId: string) {
  await requireAdminOrManager()

  let agent = await prisma.agent.findFirst({
    where: { clientId, isBuiltIn: true },
  })

  if (!agent) {
    agent = await prisma.agent.create({
      data: {
        clientId,
        name: 'Client Assistant',
        role: 'General-purpose AI assistant for this client',
        systemPrompt: ASSISTANT_SYSTEM_PROMPT,
        avatarEmoji: '✨',
        provider: 'OPENROUTER',
        model: 'moonshotai/kimi-k2.6',
        temperature: 0.7,
        maxTokens: 8192,
        enableMemory: true,
        enableRag: true,
        enableToolUse: true,
        isBuiltIn: true,
      },
    })
  } else {
    // Sync prompt + auto-bump model when the canonical default changes.
    // Also backfill enableToolUse=true on existing Client Assistant rows
    // — the registry now gates tools on this flag, and the original seed
    // had it false (equivalent to legacy `isBuiltIn` gating).
    const needsPromptSync = agent.systemPrompt !== ASSISTANT_SYSTEM_PROMPT
    const stillOnLegacyModel = agent.provider === 'OPENROUTER' && agent.model === 'moonshotai/kimi-k2'
    const needsToolUseFix = !agent.enableToolUse
    if (needsPromptSync || stillOnLegacyModel || needsToolUseFix) {
      agent = await prisma.agent.update({
        where: { id: agent.id },
        data: {
          ...(needsPromptSync ? { systemPrompt: ASSISTANT_SYSTEM_PROMPT } : {}),
          ...(stillOnLegacyModel ? { model: 'moonshotai/kimi-k2.6' } : {}),
          ...(needsToolUseFix ? { enableToolUse: true } : {}),
        },
      })
    }
  }

  // Do NOT create a conversation here — the panel creates one lazily on first send
  return { agent }
}

export async function startNewAssistantConversation(clientId: string) {
  const { userId } = await requireAdminOrManager()

  const agent = await prisma.agent.findFirst({
    where: { clientId, isBuiltIn: true },
  })
  if (!agent) throw new Error('Assistant not found')

  const conversation = await prisma.agentConversation.create({
    data: { clientId, agentId: agent.id, startedById: userId },
    include: { messages: true },
  })

  return { conversation }
}

export async function updateAssistantModel(
  clientId: string,
  provider: 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER',
  model: string
) {
  await requireAdminOrManager()

  const agent = await prisma.agent.findFirst({
    where: { clientId, isBuiltIn: true },
  })
  if (!agent) throw new Error('Assistant not found')

  await prisma.agent.update({
    where: { id: agent.id },
    data: { provider, model },
  })

  revalidatePath(`/agents/clients/${clientId}`)
  return { success: true }
}
