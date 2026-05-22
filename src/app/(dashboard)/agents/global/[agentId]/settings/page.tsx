import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Globe, Sparkles } from 'lucide-react'
import { getGlobalAgent } from '@/actions/agents/composer-config'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { GlobalAgentForm } from './global-agent-form'

export const dynamic = 'force-dynamic'

interface Props {
  params: Promise<{ agentId: string }>
}

export default async function GlobalAgentSettingsPage({ params }: Props) {
  const { agentId } = await params
  let agent
  try {
    agent = await getGlobalAgent(agentId)
  } catch {
    notFound()
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AgentsBreadcrumb
        crumbs={[
          { label: 'Global Agents', href: '/agents/global' },
          { label: agent.name },
        ]}
      />

      <div className="flex items-start gap-4 min-w-0">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
          <Globe className="h-[19px] w-[19px]" strokeWidth={2} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            <Sparkles className="h-3 w-3 text-primary" />
            <span>Global Agent · Admin</span>
          </p>
          <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight inline-flex items-center gap-2.5">
            <span aria-hidden className="text-2xl sm:text-[26px] leading-none">{agent.avatarEmoji ?? '🤖'}</span>
            <span>{agent.name}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{agent.role}</p>
        </div>
      </div>

      <GlobalAgentForm
        agentId={agent.id}
        defaults={{
          name: agent.name,
          role: agent.role,
          description: agent.description,
          avatarEmoji: agent.avatarEmoji ?? '🤖',
          // GlobalAgentForm only edits LLM providers — narrow at the
          // boundary. GOOGLE is image-only and shouldn't appear here, but
          // defend against legacy rows by snapping back to ANTHROPIC.
          provider:
            agent.provider === 'GOOGLE'
              ? 'ANTHROPIC'
              : (agent.provider as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER'),
          model: agent.model,
          temperature: agent.temperature,
          maxTokens: agent.maxTokens,
          systemPrompt: agent.systemPrompt,
        }}
      />

      <p className="text-[11px] text-muted-foreground italic">
        Reference:{' '}
        <Link href="/agents/settings#available-models" className="text-primary hover:underline">
          available models
        </Link>{' '}
        ·{' '}
        <Link href="/agents/settings#api-keys" className="text-primary hover:underline">
          API keys
        </Link>
      </p>
    </div>
  )
}
