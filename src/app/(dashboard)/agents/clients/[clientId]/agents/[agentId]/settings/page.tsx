import { notFound } from 'next/navigation'
import { getAgent } from '@/actions/agents/agents'
import { getAgentSkills, getSkills } from '@/actions/agents/skills'
import { getClient } from '@/actions/agents/clients'
import { AgentForm } from '@/components/agents/AgentForm'
import { AgentSkillsManager } from '@/components/agents/AgentSkillsManager'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { Lock, Settings, Sparkles, Zap } from 'lucide-react'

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
      <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
        <AgentsBreadcrumb crumbs={breadcrumbs} />

        {/* Header */}
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/12 text-amber-500 ring-1 ring-inset ring-amber-500/20 shadow-sm shrink-0">
            <Lock className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>{client?.name ?? 'Client'} · Built-in Agent</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              {agent.name} — Settings
            </h1>
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-2xl p-5 border border-amber-500/25 bg-amber-500/[0.06]">
          <Lock className="h-5 w-5 text-amber-500 mt-0.5 shrink-0" />
          <div className="text-sm text-foreground/85 leading-relaxed">
            <p className="font-semibold text-amber-500">System prompt is locked</p>
            <p className="mt-1.5 text-muted-foreground">
              The Client Assistant uses a fixed anti-hallucination prompt that cannot be modified.
              This ensures it only responds using verified knowledge base data.
              You can change the AI model via the ✨ panel on the client page.
              The connected Project is configured at <strong className="text-foreground">Client Settings → Connected Project</strong> and is shared by every agent in this client.
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AgentsBreadcrumb crumbs={breadcrumbs} />

      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
            <Settings className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>{client?.name ?? 'Client'} · Agent</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              {agent.name} — Settings
            </h1>
            <p className="text-sm text-muted-foreground max-w-prose">
              The Project this agent can read and act on is configured once at <strong className="text-foreground">Client Settings → Connected Project</strong> and shared across every agent in this client.
            </p>
          </div>
        </div>
      </div>

      <AgentForm clientId={clientId} agent={agent} />

      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <Zap className="h-[15px] w-[15px]" />
          </div>
          <h2 className="text-[15px] font-semibold tracking-tight">Skills</h2>
          <div className="flex-1 h-px bg-border/60" />
        </div>
        <p className="text-xs text-muted-foreground -mt-1">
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
