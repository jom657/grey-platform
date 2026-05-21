'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import type { ClientWithStats } from '@/types/agents'

const clientSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9-]+$/, 'Slug must be lowercase alphanumeric with hyphens'),
  slogan: z.string().max(200).optional(),
  websiteUrl: z.string().url().optional().or(z.literal('')),
  description: z.string().max(2000).optional(),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .or(z.literal('')),
  secondaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .or(z.literal('')),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .or(z.literal('')),
  fontPrimary: z.string().max(100).optional(),
  fontSecondary: z.string().max(100).optional(),
  toneOfVoice: z.string().max(2000).optional(),
  targetAudience: z.string().max(2000).optional(),
  forbiddenTopics: z.array(z.string()).optional(),
  logoUrl: z.string().url().optional().or(z.literal('')),
  contactEmail: z.string().email().optional().or(z.literal('')),
  ccEmails: z.array(z.string().email()).optional(),
})

export async function getClients(): Promise<ClientWithStats[]> {
  await requireAdminOrManager()

  type TokenRow = { clientId: string; tokens: bigint; costCents: bigint }

  const [clients, tokenAgg] = await Promise.all([
    prisma.client.findMany({
      include: {
        _count: { select: { agents: { where: { isBuiltIn: false } }, documents: true, conversations: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.$queryRaw<TokenRow[]>`
      SELECT c."clientId",
             COALESCE(SUM(m."inputTokens"), 0) + COALESCE(SUM(m."outputTokens"), 0) AS tokens,
             COALESCE(SUM(m."costCents"), 0) AS "costCents"
      FROM "AgentConversation" c
      JOIN "AgentMessage" m ON m."conversationId" = c.id
      GROUP BY c."clientId"
    `,
  ])

  const tokenMap = new Map(
    tokenAgg.map((row) => [
      row.clientId,
      {
        tokens: Number(row.tokens),
        costCents: Number(row.costCents),
      },
    ])
  )

  return clients.map((c) => ({
    ...c,
    totalTokens: tokenMap.get(c.id)?.tokens ?? 0,
    totalCostCents: tokenMap.get(c.id)?.costCents ?? 0,
  }))
}

export async function getClient(id: string) {
  await requireAdminOrManager()
  return prisma.client.findUnique({
    where: { id },
    include: {
      agents: { orderBy: { createdAt: 'asc' } },
      _count: { select: { documents: true, conversations: true } },
      // CRM linkage — projected without token fields so the settings
      // page can hydrate the picker without exposing encrypted blobs.
      ghlLocation: { select: { locationId: true, name: true } },
    },
  })
}

export async function createClient(data: z.infer<typeof clientSchema>) {
  const { userId } = await requireAdminOrManager()
  const parsed = clientSchema.parse(data)

  const existing = await prisma.client.findUnique({ where: { slug: parsed.slug } })
  if (existing) return { error: 'A client with this slug already exists' }

  const client = await prisma.client.create({
    data: {
      ...parsed,
      websiteUrl: parsed.websiteUrl || null,
      logoUrl: parsed.logoUrl || null,
      primaryColor: parsed.primaryColor || null,
      secondaryColor: parsed.secondaryColor || null,
      accentColor: parsed.accentColor || null,
      contactEmail: parsed.contactEmail || null,
      ccEmails: parsed.ccEmails ?? [],
      forbiddenTopics: parsed.forbiddenTopics ?? [],
      createdById: userId,
    },
  })

  revalidatePath('/agents')
  return { client }
}

export async function updateClient(
  id: string,
  data: Partial<z.infer<typeof clientSchema>>
) {
  await requireAdminOrManager()
  const parsed = clientSchema.partial().parse(data)

  if (parsed.slug) {
    const existing = await prisma.client.findFirst({
      where: { slug: parsed.slug, NOT: { id } },
    })
    if (existing) return { error: 'A client with this slug already exists' }
  }

  // Normalize empty-string contactEmail to null so the "no contact email"
  // check in sendClientUpdate works correctly.
  const cleaned = {
    ...parsed,
    ...(parsed.contactEmail !== undefined ? { contactEmail: parsed.contactEmail || null } : {}),
  }

  const client = await prisma.client.update({ where: { id }, data: cleaned })

  revalidatePath('/agents')
  revalidatePath(`/agents/clients/${id}`)
  return { client }
}

export async function deleteClient(id: string) {
  const { role } = await requireAdminOrManager()
  if (role !== 'ADMIN') return { error: 'Only ADMINs can delete clients' }

  await prisma.client.delete({ where: { id } })
  revalidatePath('/agents')
  return { success: true }
}
