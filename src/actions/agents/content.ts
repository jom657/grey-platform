'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

const createSchema = z.object({
  clientId: z.string(),
  agentId: z.string().optional(),
  conversationId: z.string().optional(),
  skillRunId: z.string().optional(),
  contentType: z.string().min(1).max(80),
  title: z.string().min(1).max(255),
  body: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

export async function getContentOutputs(clientId: string, opts?: { limit?: number; contentType?: string }) {
  await requireAdminOrManager()
  return prisma.contentOutput.findMany({
    where: {
      clientId,
      ...(opts?.contentType ? { contentType: opts.contentType } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: opts?.limit ?? 100,
  })
}

export async function createContentOutput(data: z.infer<typeof createSchema>) {
  await requireAdminOrManager()
  const parsed = createSchema.parse(data)
  const output = await prisma.contentOutput.create({
    data: {
      ...parsed,
      metadata: parsed.metadata as import('@prisma/client').Prisma.InputJsonValue ?? undefined,
    },
  })
  revalidatePath(`/agents/clients/${data.clientId}/content`)
  return { output }
}

export async function updateContentOutput(id: string, data: { userEdits?: string; userFeedback?: string; title?: string }) {
  await requireAdminOrManager()
  const output = await prisma.contentOutput.update({
    where: { id },
    data,
  })
  revalidatePath(`/agents/clients/${output.clientId}/content`)
  return { output }
}

export async function deleteContentOutput(id: string) {
  await requireAdminOrManager()
  const output = await prisma.contentOutput.findUniqueOrThrow({ where: { id } })
  await prisma.contentOutput.delete({ where: { id } })
  revalidatePath(`/agents/clients/${output.clientId}/content`)
  return { success: true }
}
