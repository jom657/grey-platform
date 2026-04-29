'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

const linkSchema = z.object({
  clientId: z.string().min(1),
  projectId: z.string().min(1),
})

/**
 * Get the single project linked to a client (one client = one project).
 * Returns null if no project is connected.
 */
export async function getClientProjectLink(clientId: string) {
  await requireAdminOrManager()
  return prisma.clientProjectLink.findUnique({
    where: { clientId },
    include: { project: { select: { id: true, name: true, status: true } } },
  })
}

export async function listAvailableProjects() {
  await requireAdminOrManager()
  return prisma.project.findMany({
    orderBy: [{ status: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, status: true, description: true },
  })
}

/**
 * Connect a client to a project. Replaces any existing link
 * (one client can only be linked to one project at a time).
 */
export async function setClientProject(input: z.infer<typeof linkSchema>) {
  await requireAdminOrManager()
  const { clientId, projectId } = linkSchema.parse(input)

  const [client, project] = await Promise.all([
    prisma.client.findUnique({ where: { id: clientId }, select: { id: true } }),
    prisma.project.findUnique({ where: { id: projectId }, select: { id: true, name: true, status: true } }),
  ])
  if (!client) return { error: 'Client not found' }
  if (!project) return { error: 'Project not found' }

  const link = await prisma.clientProjectLink.upsert({
    where: { clientId },
    create: { clientId, projectId },
    update: { projectId },
    include: { project: { select: { id: true, name: true, status: true } } },
  })

  revalidatePath(`/agents/clients/${clientId}/settings`)
  revalidatePath(`/agents/clients/${clientId}`)
  return { link }
}

export async function clearClientProject(clientId: string) {
  await requireAdminOrManager()
  await prisma.clientProjectLink.deleteMany({ where: { clientId } })
  revalidatePath(`/agents/clients/${clientId}/settings`)
  revalidatePath(`/agents/clients/${clientId}`)
  return { success: true }
}
