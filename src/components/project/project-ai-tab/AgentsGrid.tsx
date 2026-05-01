import Link from 'next/link'
import { Card } from '@/components/ui/card'
import { Bot, ArrowRight, Globe } from 'lucide-react'

interface Agent {
  id: string
  name: string
  role: string
  model: string
  provider: string
  isBuiltIn: boolean
  isGlobal: boolean
  avatarEmoji: string | null
}

interface Props {
  agents: Agent[]
  clientId: string
  projectId: string
  isAdmin: boolean
}

export function AgentsGrid({ agents, clientId, projectId, isAdmin }: Props) {
  if (agents.length === 0) {
    return null
  }
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-3">
        <Bot className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Agents
        </h3>
        <div className="flex-1 h-px bg-border/60" />
        <p className="text-[11px] text-muted-foreground tabular-nums">
          {agents.length} agent{agents.length !== 1 ? 's' : ''}
        </p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {agents.map((agent) => {
          // Per-client agents are chattable. Members get the project-side
          // chat surface (read-only training); admins get the full agents
          // tab page where they can also edit configs. Global agents are
          // display-only here — invoked via specific actions like Send
          // Client Update, not free-form chat.
          const href = agent.isGlobal
            ? null
            : isAdmin
              ? `/agents/clients/${clientId}/agents/${agent.id}`
              : `/projects/${projectId}/ai-chat/${agent.id}`
          const cardContent = (
            <div className="p-4 flex items-start gap-3 h-full relative">
              <span className="text-2xl shrink-0" aria-hidden>
                {agent.avatarEmoji ?? '🤖'}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="font-semibold text-sm tracking-tight">{agent.name}</p>
                  {agent.isGlobal && (
                    <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-semibold ring-1 ring-inset bg-amber-500/12 text-amber-500 ring-amber-500/20">
                      <Globe className="h-2.5 w-2.5" />
                      Global
                    </span>
                  )}
                  {agent.isBuiltIn && !agent.isGlobal && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold ring-1 ring-inset bg-primary/12 text-primary ring-primary/20">
                      Built-in
                    </span>
                  )}
                </div>
                <p className="text-[12px] text-muted-foreground mt-0.5 line-clamp-2">
                  {agent.role}
                </p>
                <p className="text-[10px] text-muted-foreground/70 mt-2 font-mono uppercase tracking-wide">
                  {agent.provider} · {agent.model}
                </p>
              </div>
              {href && (
                <ArrowRight className="h-4 w-4 text-muted-foreground/40 group-hover:text-primary transition-colors shrink-0" />
              )}
            </div>
          )
          if (href) {
            return (
              <Link key={agent.id} href={href} className="group block">
                <Card className="!py-0 overflow-hidden hover:ring-1 hover:ring-primary/30 transition-all h-full">
                  {cardContent}
                </Card>
              </Link>
            )
          }
          return (
            <Card key={agent.id} className="!py-0 overflow-hidden h-full">
              {cardContent}
            </Card>
          )
        })}
      </div>
    </section>
  )
}
