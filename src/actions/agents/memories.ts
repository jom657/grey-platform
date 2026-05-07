'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

const memoryTypeEnum = z.enum(['PREFERENCE', 'CORRECTION', 'FACT', 'STYLE_RULE', 'FORBIDDEN'])

export async function getMemories(clientId: string, agentId?: string) {
  await requireAdminOrManager()
  return prisma.agentMemory.findMany({
    where: { clientId, ...(agentId ? { agentId } : {}) },
    orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
  })
}

export async function createMemory(data: {
  clientId: string
  agentId?: string
  memoryType: z.infer<typeof memoryTypeEnum>
  content: string
  confidence?: number
}) {
  await requireAdminOrManager()
  const { clientId, agentId, memoryType, content, confidence = 1.0 } = data

  memoryTypeEnum.parse(memoryType)
  if (!content.trim()) return { error: 'Content is required' }

  const memory = await prisma.agentMemory.create({
    data: { clientId, agentId: agentId ?? null, memoryType, content: content.trim(), confidence },
  })

  revalidatePath(`/agents/clients/${clientId}`)
  return { memory }
}

export async function toggleMemory(id: string) {
  await requireAdminOrManager()
  const memory = await prisma.agentMemory.findUniqueOrThrow({ where: { id } })
  await prisma.agentMemory.update({
    where: { id },
    data: { active: !memory.active },
  })
  revalidatePath(`/agents/clients/${memory.clientId}`)
  return { success: true }
}

export async function updateMemory(id: string, data: {
  content: string
  memoryType: z.infer<typeof memoryTypeEnum>
}) {
  await requireAdminOrManager()
  const { content, memoryType } = data
  memoryTypeEnum.parse(memoryType)
  if (!content.trim()) return { error: 'Content is required' }
  const memory = await prisma.agentMemory.update({
    where: { id },
    data: { content: content.trim(), memoryType },
  })
  revalidatePath(`/agents/clients/${memory.clientId}`)
  return { memory }
}

export async function deleteMemory(id: string) {
  await requireAdminOrManager()
  const memory = await prisma.agentMemory.findUniqueOrThrow({ where: { id } })
  await prisma.agentMemory.delete({ where: { id } })
  revalidatePath(`/agents/clients/${memory.clientId}`)
  return { success: true }
}
