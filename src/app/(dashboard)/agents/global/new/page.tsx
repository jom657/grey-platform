import { AgentForm } from '@/components/agents/AgentForm'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { Globe, Sparkles } from 'lucide-react'

export default function NewGlobalAgentPage() {
  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AgentsBreadcrumb
        crumbs={[
          { label: 'Global Agents', href: '/agents/global' },
          { label: 'New Agent' },
        ]}
      />

      {/* Header */}
      <div className="flex items-start gap-4 min-w-0">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
          <Globe className="h-[19px] w-[19px]" strokeWidth={2} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
            <Sparkles className="h-3 w-3 text-primary" />
            <span>Global · cross-client</span>
          </p>
          <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
            New Global Agent
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            Global agents aren&apos;t tied to a single client. They surface in every
            project&apos;s AI tab and don&apos;t have access to a client&apos;s knowledge base
            or memory — design them for cross-client utility (research, automation,
            reporting), not client-voice content.
          </p>
        </div>
      </div>

      {/* No clientId prop → AgentForm uses createGlobalAgent */}
      <AgentForm />
    </div>
  )
}
