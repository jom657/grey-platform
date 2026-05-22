'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import {
  getComposerAgent,
  invalidateComposerAgentCache,
} from '@/lib/agents/client-updates/composer-agent'
import type { Agent } from '@prisma/client'

export async function getComposerAgentForAdmin(): Promise<Agent> {
  await requireAdminOrManager()
  return getComposerAgent()
}

/**
 * List all global agents (clientId IS NULL). Lazy-creates the composer
 * agent on first call so the list is never empty.
 */
export async function listGlobalAgents(): Promise<Agent[]> {
  await requireAdminOrManager()
  // Ensure the composer exists so admins see at least it.
  await getComposerAgent()
  return prisma.agent.findMany({
    where: { clientId: null },
    orderBy: [{ isBuiltIn: 'desc' }, { name: 'asc' }],
  })
}

export async function getGlobalAgent(id: string): Promise<Agent> {
  await requireAdminOrManager()
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id } })
  if (agent.clientId !== null) {
    throw new Error('Not a global agent')
  }
  return agent
}

// ─── Global agent project-access management ────────────────────────────────
// A global agent (clientId IS NULL) is available in EVERY project by default.
// Admins can restrict it to specific projects via these actions. An empty row
// set = "available everywhere"; a non-empty set = "restricted to the listed
// projects only". Enforced in src/actions/agents/project-invocation.ts.

export interface GlobalAgentProjectRow {
  projectId: string
  projectName: string
  clientName: string | null
}

export async function listGlobalAgentProjects(
  agentId: string,
): Promise<GlobalAgentProjectRow[]> {
  await requireAdminOrManager()
  const rows = await prisma.globalAgentProject.findMany({
    where: { agentId },
    include: {
      project: {
        select: {
          id: true,
          name: true,
          clientLinks: { select: { client: { select: { name: true } } }, take: 1 },
        },
      },
    },
    orderBy: { project: { name: 'asc' } },
  })
  return rows.map((r) => ({
    projectId: r.project.id,
    projectName: r.project.name,
    clientName: r.project.clientLinks[0]?.client.name ?? null,
  }))
}

// Returns ALL projects in the system with the AI-Agents client (via
// ClientProjectLink) annotated when present. Used to populate the popover
// picker on /agents/global. Cheap — projects table is small (dozens).
export async function listProjectsForGlobalAgentScope(): Promise<
  Array<{ id: string; name: string; clientName: string | null }>
> {
  await requireAdminOrManager()
  const projects = await prisma.project.findMany({
    select: {
      id: true,
      name: true,
      clientLinks: { select: { client: { select: { name: true } } }, take: 1 },
    },
    orderBy: { name: 'asc' },
  })
  return projects.map((p) => ({
    id: p.id,
    name: p.name,
    clientName: p.clientLinks[0]?.client.name ?? null,
  }))
}

const setGlobalAgentProjectsSchema = z.object({
  agentId: z.string().min(1),
  projectIds: z.array(z.string().min(1)),
})

// Bulk replace the project-access set for a global agent.
//   - empty array → agent is available in every project (no restrictions)
//   - non-empty   → agent is restricted to ONLY the listed projects
export async function setGlobalAgentProjects(
  input: z.infer<typeof setGlobalAgentProjectsSchema>,
): Promise<{ success: true } | { error: string }> {
  await requireAdminOrManager()
  const parsed = setGlobalAgentProjectsSchema.parse(input)

  // Verify the target is actually a global agent — per-client agents must
  // not use this access list since their scope is fixed by ClientProjectLink.
  const agent = await prisma.agent.findUnique({
    where: { id: parsed.agentId },
    select: { id: true, clientId: true },
  })
  if (!agent) return { error: 'Agent not found' }
  if (agent.clientId !== null) {
    return { error: 'This action only applies to global agents (clientId = null).' }
  }

  // Defense: silently drop any projectIds that don't exist so a stale UI
  // state doesn't crash the upsert.
  let projectIds = parsed.projectIds
  if (projectIds.length > 0) {
    const existing = await prisma.project.findMany({
      where: { id: { in: projectIds } },
      select: { id: true },
    })
    projectIds = existing.map((p) => p.id)
  }

  await prisma.$transaction(async (tx) => {
    await tx.globalAgentProject.deleteMany({ where: { agentId: parsed.agentId } })
    if (projectIds.length > 0) {
      await tx.globalAgentProject.createMany({
        data: projectIds.map((projectId) => ({
          agentId: parsed.agentId,
          projectId,
        })),
        skipDuplicates: true,
      })
    }
  })

  revalidatePath('/agents/global')
  return { success: true }
}

const updateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  role: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).optional().nullable(),
  avatarEmoji: z.string().max(8).optional(),
  provider: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']),
  model: z.string().min(1).max(200),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(256).max(32000),
  systemPrompt: z.string().min(1),
})

export async function updateGlobalAgent(
  agentId: string,
  input: z.infer<typeof updateSchema>
) {
  await requireAdminOrManager()
  const parsed = updateSchema.parse(input)

  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
  if (agent.clientId !== null) {
    throw new Error('Not a global agent')
  }

  await prisma.agent.update({
    where: { id: agentId },
    data: {
      ...parsed,
      description: parsed.description ?? null,
    },
  })
  invalidateComposerAgentCache()
  revalidatePath('/agents/global')
  revalidatePath(`/agents/global/${agentId}/settings`)
  revalidatePath('/agents/settings/composer')
  return { success: true }
}

/** Backwards-compat shim — old route still calls this. Defers to updateGlobalAgent. */
export async function updateComposerAgent(input: z.infer<typeof updateSchema>) {
  const composer = await getComposerAgent()
  return updateGlobalAgent(composer.id, input)
}
