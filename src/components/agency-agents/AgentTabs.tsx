'use client'

// The agent picker on the left of the chat sheet: one vertical tab per agent the agency can run.
// Labels come from AGENT_LABELS (brain-profile.ts imports only zod, so it is client-safe).
import { AGENT_LABELS } from '@/lib/agency-agents/brain-profile'
import type { RunnableAgentKey } from '@/lib/agency-agents/features'
import { cn } from '@/lib/utils'

export function AgentTabs({
  agents,
  active,
  onChange,
}: {
  agents: RunnableAgentKey[]
  active: RunnableAgentKey
  onChange: (k: RunnableAgentKey) => void
}) {
  return (
    <div role="tablist" aria-label="Agents" aria-orientation="vertical" className="flex flex-row gap-1 sm:flex-col">
      {agents.map((k) => {
        const on = k === active
        return (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(k)}
            className={cn(
              'rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors',
              on ? 'bg-primary/10 text-foreground ring-1 ring-inset ring-primary/25' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {AGENT_LABELS[k]}
          </button>
        )
      })}
    </div>
  )
}
