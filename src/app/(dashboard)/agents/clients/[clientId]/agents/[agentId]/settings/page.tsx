import { notFound } from 'next/navigation'
import { getAgent } from '@/actions/agents/agents'
import { getAgentSkills, getSkills } from '@/actions/agents/skills'
import { AgentForm } from '@/components/agents/AgentForm'
import { AgentSkillsManager } from '@/components/agents/AgentSkillsManager'

export default async function AgentSettingsPage({
  params,
}: {
  params: Promise<{ clientId: string; agentId: string }>
}) {
  const { clientId, agentId } = await params

  const [agent, agentSkills, allSkills] = await Promise.all([
    getAgent(agentId),
    getAgentSkills(agentId),
    getSkills(),
  ])

  if (!agent) notFound()

  return (
    <div className="p-6 space-y-8 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold">Agent Settings — {agent.name}</h1>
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
