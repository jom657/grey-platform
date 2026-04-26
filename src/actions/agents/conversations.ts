'use server'

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

export async function getConversations(clientId: string, agentId?: string) {
  await requireAdminOrManager()
  return prisma.agentConversation.findMany({
    where: { clientId, ...(agentId ? { agentId } : {}) },
    include: {
      agent: { select: { name: true, avatarEmoji: true } },
      _count: { select: { messages: true } },
    },
    orderBy: { updatedAt: 'desc' },
    take: 50,
  })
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
