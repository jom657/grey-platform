'use server'

import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { revalidatePath } from 'next/cache'

const ASSISTANT_SYSTEM_PROMPT = `You are the dedicated AI assistant for this client. You have full access to:
- All knowledge base documents uploaded for this client
- All stored memories and facts about this client
- The client's brand guidelines, tone of voice, and target audience

Your job is to help the team with anything related to this client:
- Answer questions about the client's business, products, or audience
- Help create content, strategies, and campaigns
- Analyze uploaded documents and files
- Provide insights based on the client's knowledge base
- Help set up and configure new AI agents for this client
- Summarize conversations and activity

Always respond in the context of this specific client. Do not bring in knowledge about other clients.`

export async function getOrCreateClientAssistant(clientId: string) {
  const { userId } = await requireAdminOrManager()

  // Find existing built-in assistant agent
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
        model: 'moonshotai/kimi-k2',
        temperature: 0.7,
        maxTokens: 8192,
        enableMemory: true,
        enableRag: true,
        enableToolUse: false,
        isBuiltIn: true,
      },
    })
  }

  // Reuse the most recent conversation or create a new one
  let conversation = await prisma.agentConversation.findFirst({
    where: { agentId: agent.id, clientId },
    orderBy: { updatedAt: 'desc' },
    include: {
      messages: {
        where: { role: { in: ['USER', 'ASSISTANT'] } },
        orderBy: { createdAt: 'asc' },
        take: 60,
      },
    },
  })

  if (!conversation) {
    conversation = await prisma.agentConversation.create({
      data: { clientId, agentId: agent.id, startedById: userId },
      include: {
        messages: true,
      },
    })
  }

  return { agent, conversation }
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
