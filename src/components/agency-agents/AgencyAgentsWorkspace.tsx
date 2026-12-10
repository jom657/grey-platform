'use client'

// The /portal/agents page body: the agent tabs and that agent's agency-level chat (no client; the
// agent asks which client when it needs one). The panel is keyed so switching agents starts it fresh.
import { useState } from 'react'
import type { RunnableAgentKey } from '@/lib/agency-agents/features'
import { AgentChatPanel } from './AgentChatPanel'
import { AgentTabs } from './AgentTabs'

export function AgencyAgentsWorkspace({ agents, canWrite }: { agents: RunnableAgentKey[]; canWrite: boolean }) {
  const [picked, setPicked] = useState<RunnableAgentKey | null>(null)
  const active = picked && agents.includes(picked) ? picked : (agents[0] ?? null)
  if (active === null) return null

  return (
    <div className="flex h-[calc(100dvh-14rem)] min-h-[520px] flex-col overflow-hidden rounded-2xl border border-border bg-card sm:flex-row">
      <div className="shrink-0 border-b border-border p-3 sm:w-44 sm:border-b-0 sm:border-r">
        <AgentTabs agents={agents} active={active} onChange={setPicked} />
      </div>
      <AgentChatPanel key={`agency:${active}`} clientAccountId={null} agentKey={active} canWrite={canWrite} />
    </div>
  )
}
