'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

const agentSchema = z.object({
  name: z.string().min(1).max(100),
  role: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  systemPrompt: z.string().min(1),
  avatarEmoji: z.string().max(8).default('🤖'),
  provider: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']).default('ANTHROPIC'),
  model: z.string().min(1),
  temperature: z.number().min(0).max(2).default(1.0),
  maxTokens: z.number().int().min(256).max(32000).default(4096),
  enableMemory: z.boolean().default(true),
  enableRag: z.boolean().default(true),
  enableToolUse: z.boolean().default(true),
  // Image generation — off by default. When ON, the generate_image tool is
  // registered for this agent. Provider/model override fields are optional;
  // null/undefined means "fall back to SystemSettings image defaults".
  enableImageGen: z.boolean().default(false),
  imageProviderOverride: z
    .enum(['GOOGLE', 'OPENAI'])
    .nullable()
    .optional(),
  imageModelOverride: z.string().max(200).nullable().optional(),
})

export async function getAgents(clientId: string) {
  await requireAdminOrManager()
  return prisma.agent.findMany({
    where: { clientId, enabled: true },
    orderBy: { createdAt: 'asc' },
  })
}

export async function getAgent(id: string) {
  await requireAdminOrManager()
  return prisma.agent.findUnique({
    where: { id },
    include: {
      client: true,
      skills: { include: { skill: true } },
    },
  })
}

export async function createAgent(clientId: string, data: z.infer<typeof agentSchema>) {
  await requireAdminOrManager()
  const parsed = agentSchema.parse(data)

  const agent = await prisma.agent.create({
    data: { ...parsed, clientId },
  })

  revalidatePath(`/agents/clients/${clientId}`)
  return { agent }
}

/**
 * Create a global agent (clientId: null). Global agents aren't scoped to a
 * specific client — they're listed at /agents/global and surface in every
 * project's AI tab. ADMIN/MANAGER only.
 */
export async function createGlobalAgent(data: z.infer<typeof agentSchema>) {
  await requireAdminOrManager()
  const parsed = agentSchema.parse(data)

  const agent = await prisma.agent.create({
    data: { ...parsed, clientId: null, isBuiltIn: false },
  })

  revalidatePath('/agents/global')
  return { agent }
}

export async function updateAgent(id: string, data: Partial<z.infer<typeof agentSchema>>) {
  await requireAdminOrManager()
  const parsed = agentSchema.partial().parse(data)

  // Per-client built-in agents have system-managed prompts (the auto-created
  // Client Assistant). Global built-ins (clientId IS NULL) — like the Client
  // Update Composer — are fully admin-editable.
  const existing = await prisma.agent.findUniqueOrThrow({
    where: { id },
    select: { isBuiltIn: true, clientId: true },
  })
  if (existing.isBuiltIn && existing.clientId !== null) {
    delete parsed.systemPrompt
    delete parsed.name
    delete parsed.role
  }

  const agent = await prisma.agent.update({ where: { id }, data: parsed })

  if (agent.clientId) {
    revalidatePath(`/agents/clients/${agent.clientId}`)
    revalidatePath(`/agents/clients/${agent.clientId}/agents/${id}`)
  } else {
    revalidatePath('/agents/settings/composer')
  }
  return { agent }
}

export async function deleteAgent(id: string) {
  const { role } = await requireAdminOrManager()
  if (role !== 'ADMIN') return { error: 'Only ADMINs can delete agents' }

  const agent = await prisma.agent.findUniqueOrThrow({ where: { id } })
  if (!agent.clientId) {
    return { error: 'System agents cannot be deleted' }
  }
  await prisma.agent.delete({ where: { id } })
  revalidatePath(`/agents/clients/${agent.clientId}`)
  return { success: true }
}

export type AgentUsageStat = {
  agentId: string
  totalTokens: number
  totalCostCents: number
  conversationCount: number
  lastActive: Date | null
}

export async function getAgentUsageStats(clientId: string): Promise<AgentUsageStat[]> {
  await requireAdminOrManager()

  type Row = {
    agentId: string
    totalTokens: bigint
    totalCostCents: bigint
    conversationCount: bigint
    lastActive: Date | null
  }

  const rows = await prisma.$queryRaw<Row[]>`
    SELECT
      a.id                                                          AS "agentId",
      COALESCE(SUM(m."inputTokens"), 0)
        + COALESCE(SUM(m."outputTokens"), 0)
        + COALESCE(SUM(sr."tokensUsed"), 0)                        AS "totalTokens",
      COALESCE(SUM(m."costCents"), 0)
        + COALESCE(SUM(sr."costCents"), 0)                         AS "totalCostCents",
      COUNT(DISTINCT c.id)                                         AS "conversationCount",
      GREATEST(MAX(m."createdAt"), MAX(sr."completedAt"))          AS "lastActive"
    FROM "Agent" a
    LEFT JOIN "AgentConversation" c  ON c."agentId" = a.id
    LEFT JOIN "AgentMessage"      m  ON m."conversationId" = c.id
    LEFT JOIN "SkillRun"          sr ON sr."agentId" = a.id
    WHERE a."clientId" = ${clientId}
    GROUP BY a.id
  `

  return rows.map((r) => ({
    agentId: r.agentId,
    totalTokens: Number(r.totalTokens),
    totalCostCents: Number(r.totalCostCents),
    conversationCount: Number(r.conversationCount),
    lastActive: r.lastActive,
  }))
}
