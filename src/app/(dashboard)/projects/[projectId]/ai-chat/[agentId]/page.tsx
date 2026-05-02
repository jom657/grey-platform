import { notFound, redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import {
  pmCreateConversation,
  pmGetConversation,
  pmListAgentConversations,
} from '@/actions/agents/project-invocation'
import { requireProjectMembership } from '@/lib/agents/auth'
import { ProjectChatPanel } from '@/components/project/project-chat/ProjectChatPanel'

export const dynamic = 'force-dynamic'

interface Props {
  params: Promise<{ projectId: string; agentId: string }>
  searchParams: Promise<{ c?: string }>
}

export default async function ProjectAiChatPage({ params, searchParams }: Props) {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const [{ projectId, agentId }, { c: conversationIdParam }] = await Promise.all([
    params,
    searchParams,
  ])

  // Verify project access first; this also resolves the linked client.
  let ctx
  try {
    ctx = await requireProjectMembership(projectId)
  } catch {
    notFound()
  }

  // Look up the agent. Allow per-client (matching link) and global agents.
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: {
      id: true,
      name: true,
      role: true,
      model: true,
      provider: true,
      avatarEmoji: true,
      isBuiltIn: true,
      clientId: true,
      enabled: true,
    },
  })
  if (!agent || !agent.enabled) notFound()
  if (agent.clientId !== null && agent.clientId !== ctx.client.id) {
    notFound()
  }

  // Existing conversations for the sidebar
  const conversations = await pmListAgentConversations(projectId, agentId)

  // Resolve which conversation to show. Prefer ?c=, else most recent, else create.
  let conv
  if (conversationIdParam) {
    try {
      conv = await pmGetConversation(projectId, conversationIdParam)
    } catch {
      conv = null
    }
  } else if (conversations[0]) {
    conv = await pmGetConversation(projectId, conversations[0].id)
  }
  if (!conv) {
    const created = await pmCreateConversation(projectId, agentId)
    redirect(`/projects/${projectId}/ai-chat/${agentId}?c=${created.id}`)
  }

  const isGlobal = agent.clientId === null

  return (
    <div className="h-screen flex flex-col">
      <ProjectChatPanel
        projectId={projectId}
        agent={{
          id: agent.id,
          name: agent.name,
          role: agent.role,
          model: agent.model,
          provider: agent.provider,
          avatarEmoji: agent.avatarEmoji,
          isBuiltIn: agent.isBuiltIn,
          isGlobal,
        }}
        initialConversationId={conv.id}
        initialMessages={conv.messages}
        initialConversations={conversations}
        backHref={`/projects/${projectId}`}
      />
    </div>
  )
}
