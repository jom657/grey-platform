import { Card } from '@/components/ui/card'
import { Bot, ArrowRight, Globe } from 'lucide-react'
import { ProjectChatSheet } from '@/components/project/project-chat/ProjectChatSheet'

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
  projectId: string
}

export function AgentsGrid({ agents, projectId }: Props) {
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
              </div>
              {!agent.isGlobal && (
                <ArrowRight className="h-4 w-4 text-muted-foreground/40 group-hover:text-primary transition-colors shrink-0" />
              )}
            </div>
          )

          // Global agents are display-only here — they're invoked via
          // specific actions like Send Client Update, not free-form chat.
          if (agent.isGlobal) {
            return (
              <Card key={agent.id} className="!py-0 overflow-hidden h-full opacity-90">
                {cardContent}
              </Card>
            )
          }
          return (
            <ProjectChatSheet key={agent.id} projectId={projectId} agentId={agent.id}>
              <button type="button" className="group block w-full text-left">
                <Card className="!py-0 overflow-hidden hover:ring-1 hover:ring-primary/30 transition-all h-full">
                  {cardContent}
                </Card>
              </button>
            </ProjectChatSheet>
          )
        })}
      </div>
    </section>
  )
}
