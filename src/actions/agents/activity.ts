'use server'

import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

export type ActivityEvent = {
  id: string
  type: 'skill_run' | 'conversation' | 'document' | 'memory'
  label: string
  detail: string | null
  status: string | null
  createdAt: Date
  href: string | null
}

export async function getClientActivity(clientId: string, limit = 30): Promise<ActivityEvent[]> {
  await requireAdminOrManager()

  const [skillRuns, conversations, documents, memories] = await Promise.all([
    prisma.skillRun.findMany({
      where: { clientId },
      orderBy: { queuedAt: 'desc' },
      take: limit,
      select: {
        id: true, skillName: true, status: true, queuedAt: true,
        skill: { select: { displayName: true } },
        agent: { select: { name: true } },
      },
    }),
    prisma.agentConversation.findMany({
      where: { clientId, agent: { isBuiltIn: false } },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true, title: true, createdAt: true,
        agent: { select: { id: true, name: true } },
      },
    }),
    prisma.knowledgeDocument.findMany({
      where: { clientId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { id: true, title: true, status: true, createdAt: true, sourceType: true },
    }),
    prisma.agentMemory.findMany({
      where: { clientId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { id: true, content: true, memoryType: true, createdAt: true },
    }),
  ])

  const events: ActivityEvent[] = [
    ...skillRuns.map((r) => ({
      id: `skill-${r.id}`,
      type: 'skill_run' as const,
      label: r.skill?.displayName ?? r.skillName,
      detail: r.agent ? `via ${r.agent.name}` : 'manual',
      status: r.status,
      createdAt: r.queuedAt,
      href: '/agents/tasks',
    })),
    ...conversations.map((c) => ({
      id: `conv-${c.id}`,
      type: 'conversation' as const,
      label: c.title ?? 'Conversation',
      detail: c.agent ? `with ${c.agent.name}` : null,
      status: null,
      createdAt: c.createdAt,
      href: c.agent ? `/agents/clients/${clientId}/agents/${c.agent.id}?conversation=${c.id}` : null,
    })),
    ...documents.map((d) => ({
      id: `doc-${d.id}`,
      type: 'document' as const,
      label: d.title,
      detail: d.sourceType,
      status: d.status,
      createdAt: d.createdAt,
      href: `/agents/clients/${clientId}/knowledge`,
    })),
    ...memories.map((m) => ({
      id: `mem-${m.id}`,
      type: 'memory' as const,
      label: m.content.slice(0, 60) + (m.content.length > 60 ? '…' : ''),
      detail: m.memoryType,
      status: null,
      createdAt: m.createdAt,
      href: null,
    })),
  ]

  return events
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, limit)
}
