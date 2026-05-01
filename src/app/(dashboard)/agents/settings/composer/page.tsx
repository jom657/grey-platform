import Link from 'next/link'
import { Sparkles, Send } from 'lucide-react'
import { getComposerAgentForAdmin } from '@/actions/agents/composer-config'
import { ComposerConfigForm } from './composer-config-form'

export default async function ComposerSettingsPage() {
  const agent = await getComposerAgentForAdmin()
  return (
    <div className="mx-auto w-full max-w-[900px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <div className="flex items-start gap-4 min-w-0">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
          <Send className="h-[19px] w-[19px]" strokeWidth={2} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
            <Sparkles className="h-3 w-3 text-primary" />
            <span>AI Agents · Global · Admin</span>
          </p>
          <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
            Client Update Composer
          </h1>
          <p className="text-sm text-muted-foreground">
            System agent that drafts client progress emails. Used by every project's AI tab
            "Send Client Update" flow. Configure the model and tone once — applies across all
            clients. Members on project pages can <em>use</em> this agent but cannot configure
            it; that lives only here.
          </p>
        </div>
      </div>

      <ComposerConfigForm
        agentId={agent.id}
        defaults={{
          provider: agent.provider,
          model: agent.model,
          temperature: agent.temperature,
          maxTokens: agent.maxTokens,
          systemPrompt: agent.systemPrompt,
        }}
      />

      <p className="text-xs text-muted-foreground">
        Reference:{' '}
        <Link href="/agents/settings/models" className="text-primary hover:underline">
          available models
        </Link>{' '}
        ·{' '}
        <Link href="/agents/settings/api-keys" className="text-primary hover:underline">
          API keys
        </Link>
      </p>
    </div>
  )
}
