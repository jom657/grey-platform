'use server'

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

export interface ConversationRow {
  id: string
  title: string | null
  agentId: string
  agentName: string
  agentEmoji: string | null
  isBuiltIn: boolean
  messageCount: number
  totalTokens: number
  totalCostCents: number
  updatedAt: Date
  createdAt: Date
}

export async function getConversations(clientId: string, agentId?: string): Promise<ConversationRow[]> {
  await requireAdminOrManager()

  const rows = await prisma.agentConversation.findMany({
    where: {
      clientId,
      ...(agentId ? { agentId } : {}),
      // Only show conversations that have at least one message
      messages: { some: {} },
    },
    include: {
      agent: { select: { id: true, name: true, avatarEmoji: true, isBuiltIn: true } },
      messages: {
        where: { role: 'ASSISTANT' },
        select: { inputTokens: true, outputTokens: true, costCents: true },
      },
      _count: { select: { messages: true } },
    },
    orderBy: { updatedAt: 'desc' },
    take: 500,
  })

  return rows.map((conv) => ({
    id: conv.id,
    title: conv.title,
    agentId: conv.agent.id,
    agentName: conv.agent.name,
    agentEmoji: conv.agent.avatarEmoji,
    isBuiltIn: conv.agent.isBuiltIn,
    messageCount: conv._count.messages,
    totalTokens: conv.messages.reduce(
      (sum, m) => sum + (m.inputTokens ?? 0) + (m.outputTokens ?? 0),
      0
    ),
    totalCostCents: conv.messages.reduce((sum, m) => sum + (m.costCents ?? 0), 0),
    updatedAt: conv.updatedAt,
    createdAt: conv.createdAt,
  }))
}

export async function getConversation(id: string) {
  await requireAdminOrManager()
  return prisma.agentConversation.findUnique({
    where: { id },
    include: {
      agent: true,
      client: true,
      messages: { orderBy: { createdAt: 'asc' } },
    },
  })
}

export async function createConversation(clientId: string, agentId: string, title?: string) {
  const { userId } = await requireAdminOrManager()

  const conversation = await prisma.agentConversation.create({
    data: { clientId, agentId, title: title ?? null, startedById: userId },
  })

  return { conversation }
}

export async function deleteConversation(id: string) {
  await requireAdminOrManager()
  const conv = await prisma.agentConversation.findUniqueOrThrow({ where: { id } })
  await prisma.agentConversation.delete({ where: { id } })
  revalidatePath(`/agents/clients/${conv.clientId}/conversations`)
  return { success: true }
}
