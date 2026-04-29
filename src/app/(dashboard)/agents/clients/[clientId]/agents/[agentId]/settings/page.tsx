import { notFound } from 'next/navigation'
import { getAgent } from '@/actions/agents/agents'
import { getAgentSkills, getSkills } from '@/actions/agents/skills'
import { getClient } from '@/actions/agents/clients'
import { AgentForm } from '@/components/agents/AgentForm'
import { AgentSkillsManager } from '@/components/agents/AgentSkillsManager'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { Lock } from 'lucide-react'

export default async function AgentSettingsPage({
  params,
}: {
  params: Promise<{ clientId: string; agentId: string }>
}) {
  const { clientId, agentId } = await params

  const [agent, agentSkills, allSkills, client] = await Promise.all([
    getAgent(agentId),
    getAgentSkills(agentId),
    getSkills(),
    getClient(clientId),
  ])

  if (!agent) notFound()

  const breadcrumbs = [
    { label: 'Clients', href: '/agents' },
    { label: client?.name ?? 'Client', href: `/agents/clients/${clientId}` },
    { label: agent.name, href: `/agents/clients/${clientId}/agents/${agentId}` },
    { label: 'Settings' },
  ]

  // Built-in assistant: only model/provider is configurable, no prompt editing
  if (agent.isBuiltIn) {
    return (
      <div className="p-8 space-y-4">
        <AgentsBreadcrumb crumbs={breadcrumbs} />
        <h1 className="text-2xl font-semibold tracking-tight text-white/95">Agent Settings — {agent.name}</h1>
        <div className="flex items-start gap-3 rounded-xl p-4 border border-amber-500/20 bg-amber-500/05">
          <Lock className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
          <div className="text-sm text-amber-300/80">
            <p className="font-semibold text-amber-300">System prompt is locked</p>
            <p className="mt-1 text-amber-300/60">
              The Client Assistant uses a fixed anti-hallucination prompt that cannot be modified.
              This ensures it only responds using verified knowledge base data.
              You can change the AI model via the ✨ panel on the client page.
              The connected Project is configured at <strong>Client Settings → Connected Project</strong> and is shared by every agent in this client.
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="p-8 space-y-8">
      <div>
        <AgentsBreadcrumb crumbs={breadcrumbs} />
        <h1 className="text-2xl font-semibold tracking-tight text-white/95">Agent Settings — {agent.name}</h1>
        <p className="text-xs text-white/40 mt-1">
          The Project this agent can read and act on is configured once at <strong>Client Settings → Connected Project</strong> and shared across every agent in this client.
        </p>
      </div>

      <AgentForm clientId={clientId} agent={agent} />

      <div>
        <h2 className="text-lg font-semibold mb-1">Skills</h2>
        <p className="text-xs text-muted-foreground mb-3">
          Attach skills to let this agent call prompt templates and HTTP endpoints.
        </p>
        <AgentSkillsManager
          agentId={agentId}
          clientId={clientId}
          attachedSkills={agentSkills as Parameters<typeof AgentSkillsManager>[0]['attachedSkills']}
          allSkills={allSkills as Parameters<typeof AgentSkillsManager>[0]['allSkills']}
        />
      </div>
    </div>
  )
}
