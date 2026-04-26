import prisma from '@/lib/prisma'
import { getProvider } from './providers'
import { retrieveContext } from './retrieval/rag'
import { buildSystemPrompt } from './prompt-builder'
import { calculateCostCents } from './cost-calculator'
import type { StreamChunk } from './providers'

// Fire-and-forget: enqueue memory extraction + summarization after each turn
function enqueueMemoryJobs(conversationId: string) {
  import('@/lib/agents/queue')
    .then(({ memoryQueue }) => {
      memoryQueue
        .add('memory-extract', { conversationId }, { jobId: `extract-${conversationId}-${Date.now()}` })
        .catch(() => {/* Redis not available — skip silently */})
      memoryQueue
        .add('conversation-summarize', { conversationId }, { jobId: `summarize-${conversationId}-${Date.now()}`, delay: 2000 })
        .catch(() => {/* Redis not available — skip silently */})
    })
    .catch(() => {/* ignore */})
}

export interface AgentTurnParams {
  conversationId: string
  userMessage: string
}

export interface AgentTurnResult {
  assistantMessage: string
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  costCents: number
  modelUsed: string
}

async function loadConversationContext(conversationId: string) {
  return prisma.agentConversation.findUniqueOrThrow({
    where: { id: conversationId },
    include: {
      agent: true,
      client: true,
      messages: {
        where: { role: { in: ['USER', 'ASSISTANT'] } },
        orderBy: { createdAt: 'asc' },
        take: 40,
      },
    },
  })
}

export async function runAgentTurn(params: AgentTurnParams): Promise<AgentTurnResult> {
  const { conversationId, userMessage } = params
  const conversation = await loadConversationContext(conversationId)
  const { agent, client } = conversation

  const [ragChunks, memories] = await Promise.all([
    agent.enableRag ? retrieveContext(client.id, userMessage) : Promise.resolve([]),
    agent.enableMemory
      ? prisma.agentMemory.findMany({
          where: { clientId: client.id, active: true },
          orderBy: { createdAt: 'desc' },
          take: 20,
        })
      : Promise.resolve([]),
  ])

  const systemPrompt = buildSystemPrompt({ agent, client, ragChunks, memories })

  // Auto-title from first user message
  if (!conversation.title && conversation.messages.length === 0) {
    const title = userMessage.replace(/\s+/g, ' ').trim().slice(0, 80)
    await prisma.agentConversation.update({
      where: { id: conversationId },
      data: { title },
    })
  }

  await prisma.agentMessage.create({
    data: { conversationId, role: 'USER', content: userMessage },
  })

  const history = conversation.messages
    .slice(-20)
    .map((m) => ({ role: m.role.toLowerCase() as 'user' | 'assistant', content: m.content }))
  history.push({ role: 'user', content: userMessage })

  const provider = await getProvider(agent.provider as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER')

  const result = await provider.chat({
    model: agent.model,
    system: systemPrompt,
    messages: history,
    maxTokens: agent.maxTokens,
    temperature: agent.temperature,
    enablePromptCaching: agent.provider === 'ANTHROPIC',
  })

  const costCents = calculateCostCents({
    model: result.modelUsed,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cachedTokens: result.cachedTokens,
  })

  await prisma.agentMessage.create({
    data: {
      conversationId,
      role: 'ASSISTANT',
      content: result.content,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cachedTokens: result.cachedTokens,
      costCents,
      modelUsed: result.modelUsed,
    },
  })

  await prisma.agentConversation.update({
    where: { id: conversationId },
    data: { updatedAt: new Date() },
  })

  enqueueMemoryJobs(conversationId)

  return {
    assistantMessage: result.content,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cachedTokens: result.cachedTokens,
    costCents,
    modelUsed: result.modelUsed,
  }
}

// Generator-based streaming turn — caller is responsible for saving messages
export async function* streamAgentTurn(params: AgentTurnParams): AsyncGenerator<StreamChunk & { savedUserMessageId?: string }> {
  const { conversationId, userMessage } = params
  const conversation = await loadConversationContext(conversationId)
  const { agent, client } = conversation

  const [ragChunks, memories] = await Promise.all([
    agent.enableRag ? retrieveContext(client.id, userMessage) : Promise.resolve([]),
    agent.enableMemory
      ? prisma.agentMemory.findMany({
          where: { clientId: client.id, active: true },
          orderBy: { createdAt: 'desc' },
          take: 20,
        })
      : Promise.resolve([]),
  ])

  const systemPrompt = buildSystemPrompt({ agent, client, ragChunks, memories })

  // Auto-title from first user message
  if (!conversation.title && conversation.messages.length === 0) {
    const title = userMessage.replace(/\s+/g, ' ').trim().slice(0, 80)
    await prisma.agentConversation.update({
      where: { id: conversationId },
      data: { title },
    })
  }

  const userMsg = await prisma.agentMessage.create({
    data: { conversationId, role: 'USER', content: userMessage },
  })
  yield { type: 'delta', delta: '', savedUserMessageId: userMsg.id }

  const history = conversation.messages
    .slice(-20)
    .map((m) => ({ role: m.role.toLowerCase() as 'user' | 'assistant', content: m.content }))
  history.push({ role: 'user', content: userMessage })

  const provider = await getProvider(agent.provider as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER')

  const stream = provider.stream({
    model: agent.model,
    system: systemPrompt,
    messages: history,
    maxTokens: agent.maxTokens,
    temperature: agent.temperature,
    enablePromptCaching: agent.provider === 'ANTHROPIC',
  })

  for await (const chunk of stream) {
    if (chunk.type === 'delta') {
      yield chunk
    } else if (chunk.type === 'done' && chunk.result) {
      const costCents = calculateCostCents({
        model: chunk.result.modelUsed,
        inputTokens: chunk.result.inputTokens,
        outputTokens: chunk.result.outputTokens,
        cachedTokens: chunk.result.cachedTokens,
      })

      await prisma.agentMessage.create({
        data: {
          conversationId,
          role: 'ASSISTANT',
          content: chunk.result.content,
          inputTokens: chunk.result.inputTokens,
          outputTokens: chunk.result.outputTokens,
          cachedTokens: chunk.result.cachedTokens,
          costCents,
          modelUsed: chunk.result.modelUsed,
        },
      })

      await prisma.agentConversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
      })

      enqueueMemoryJobs(conversationId)

      yield { type: 'done', result: { ...chunk.result, content: chunk.result.content } }
    } else if (chunk.type === 'error') {
      yield chunk
    }
  }
}
