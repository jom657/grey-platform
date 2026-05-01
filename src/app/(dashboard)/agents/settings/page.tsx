import Link from 'next/link'
import { Card } from '@/components/ui/card'
import {
  Settings,
  Sparkles,
  Cpu,
  Lock,
  KeyRound,
  ShieldCheck,
} from 'lucide-react'
import { getApiKeys } from '@/actions/agents/api-keys'
import { ApiKeyForm } from '@/components/agents/ApiKeyForm'
import { DeleteApiKeyButton } from '@/components/agents/DeleteApiKeyButton'
import { getSystemDefaultLLMForAdmin } from '@/actions/agents/system-defaults'
import { SystemDefaultLLMForm } from './models/system-default-llm-form'

export const dynamic = 'force-dynamic'

const PROVIDERS = [
  {
    name: 'Anthropic',
    key: 'ANTHROPIC' as const,
    envVar: 'ANTHROPIC_API_KEY',
    accent: 'bg-primary/12 text-primary ring-primary/20',
    dot: 'bg-primary',
    models: [
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', tier: 'Recommended', inputPer1M: '$3.00', outputPer1M: '$15.00' },
      { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5', tier: 'Fast', inputPer1M: '$1.00', outputPer1M: '$5.00' },
      { id: 'claude-opus-4-7', label: 'Claude Opus 4.7', tier: 'Most Capable', inputPer1M: '$15.00', outputPer1M: '$75.00' },
    ],
  },
  {
    name: 'OpenAI',
    key: 'OPENAI' as const,
    envVar: 'OPENAI_API_KEY',
    accent: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/20',
    dot: 'bg-emerald-500',
    models: [
      { id: 'gpt-4.1', label: 'GPT-4.1', tier: 'Recommended', inputPer1M: '$2.00', outputPer1M: '$8.00' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini', tier: 'Fast', inputPer1M: '$0.40', outputPer1M: '$1.60' },
      { id: 'gpt-4o', label: 'GPT-4o', tier: 'Capable', inputPer1M: '$2.50', outputPer1M: '$10.00' },
      { id: 'gpt-4o-mini', label: 'GPT-4o Mini', tier: 'Fast', inputPer1M: '$0.15', outputPer1M: '$0.60' },
      { id: 'o3-mini', label: 'o3-mini', tier: 'Reasoning', inputPer1M: '$1.10', outputPer1M: '$4.40' },
    ],
  },
  {
    name: 'OpenRouter',
    key: 'OPENROUTER' as const,
    envVar: 'OPENROUTER_API_KEY',
    accent: 'bg-accent/12 text-accent ring-accent/20',
    dot: 'bg-accent',
    models: [
      { id: 'moonshotai/kimi-k2.6', label: 'Kimi K2.6 (Default)', tier: 'Recommended', inputPer1M: '$0.55', outputPer1M: '$2.20' },
      { id: 'anthropic/claude-haiku-4', label: 'Claude Haiku 4', tier: 'Anthropic', inputPer1M: '$1.00', outputPer1M: '$5.00' },
      { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4', tier: 'Anthropic', inputPer1M: '$3.00', outputPer1M: '$15.00' },
      { id: 'openai/gpt-4o', label: 'GPT-4o', tier: 'OpenAI', inputPer1M: '$2.50', outputPer1M: '$10.00' },
      { id: 'openai/gpt-4.1', label: 'GPT-4.1', tier: 'OpenAI', inputPer1M: '$2.00', outputPer1M: '$8.00' },
      { id: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro', tier: 'Google', inputPer1M: '$1.25', outputPer1M: '$10.00' },
      { id: 'google/gemini-2.0-flash', label: 'Gemini 2.0 Flash', tier: 'Google', inputPer1M: '$0.10', outputPer1M: '$0.40' },
      { id: 'meta-llama/llama-4-maverick', label: 'Llama 4 Maverick', tier: 'Meta', inputPer1M: '$0.20', outputPer1M: '$0.60' },
    ],
  },
]

const TIER_CHIPS: Record<string, string> = {
  Recommended: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/20',
  Fast: 'bg-accent/12 text-accent ring-accent/20',
  'Most Capable': 'bg-primary/12 text-primary ring-primary/20',
  Capable: 'bg-primary/12 text-primary ring-primary/20',
  Reasoning: 'bg-amber-500/12 text-amber-500 ring-amber-500/20',
  Anthropic: 'bg-primary/12 text-primary ring-primary/20',
  OpenAI: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/20',
  Google: 'bg-amber-500/12 text-amber-500 ring-amber-500/20',
  Meta: 'bg-accent/12 text-accent ring-accent/20',
}

export default async function AiSettingsPage() {
  const [systemDefault, keys] = await Promise.all([
    getSystemDefaultLLMForAdmin(),
    getApiKeys(),
  ])

  return (
    <div className="mx-auto w-full max-w-[1100px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-10">
      {/* Header */}
      <div className="flex items-start gap-4 min-w-0">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
          <Settings className="h-[19px] w-[19px]" strokeWidth={2} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
            <Sparkles className="h-3 w-3 text-primary" />
            <span>AI Agents · Settings · Admin</span>
          </p>
          <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
            AI Settings
          </h1>
          <p className="text-sm text-muted-foreground">
            Provider keys, default model, and available-model reference — everything an
            admin needs to keep the AI side wired and tuned.
          </p>
        </div>
      </div>

      {/* Quick nav */}
      <nav className="flex flex-wrap gap-2 text-[12px]">
        <a
          href="#default-model"
          className="px-3 py-1.5 rounded-md ring-1 ring-inset ring-border/60 hover:bg-muted/40 hover:text-foreground text-muted-foreground transition-colors"
        >
          Default model
        </a>
        <a
          href="#api-keys"
          className="px-3 py-1.5 rounded-md ring-1 ring-inset ring-border/60 hover:bg-muted/40 hover:text-foreground text-muted-foreground transition-colors"
        >
          API keys
        </a>
        <a
          href="#available-models"
          className="px-3 py-1.5 rounded-md ring-1 ring-inset ring-border/60 hover:bg-muted/40 hover:text-foreground text-muted-foreground transition-colors"
        >
          Available models
        </a>
      </nav>

      {/* Section 1: Default Model */}
      <section id="default-model" className="space-y-3 scroll-mt-6">
        <div className="flex items-center gap-3">
          <Cpu className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Default Model
          </h2>
          <div className="flex-1 h-px bg-border/60" />
        </div>
        <SystemDefaultLLMForm
          defaultProvider={systemDefault.provider}
          defaultModel={systemDefault.model}
        />
      </section>

      {/* Section 2: API Keys */}
      <section id="api-keys" className="space-y-3 scroll-mt-6">
        <div className="flex items-center gap-3">
          <ShieldCheck className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            API Keys
          </h2>
          <div className="flex-1 h-px bg-border/60" />
        </div>
        <p className="text-[12px] text-muted-foreground inline-flex items-center gap-1.5">
          <Lock className="h-3 w-3 text-muted-foreground/80 shrink-0" />
          Encrypted with AES-256-GCM. Once saved, keys cannot be read back — only replaced.
        </p>

        <Card className="!py-0 relative overflow-hidden">
          <div className="pointer-events-none absolute -top-16 -right-16 h-36 w-36 rounded-full bg-primary/12 blur-3xl" />
          <div className="relative p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
                <KeyRound className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-[14px] font-semibold tracking-tight">Add new key</h3>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Provide your provider key — encrypted at rest.
                </p>
              </div>
            </div>
            <ApiKeyForm />
          </div>
        </Card>

        <div className="space-y-5">
          {PROVIDERS.map((provider) => {
            const list = keys.filter((k) => k.provider === provider.key)
            return (
              <div key={provider.key} className="space-y-2">
                <div className="flex items-center gap-3">
                  <div className={`h-2 w-2 rounded-full ${provider.dot}`} />
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-[0.08em] ring-1 ring-inset ${provider.accent}`}
                  >
                    {provider.name}
                  </span>
                  <code className="text-[10px] bg-muted/60 ring-1 ring-inset ring-border/60 px-2 py-0.5 rounded font-mono text-muted-foreground">
                    {provider.envVar}
                  </code>
                  <span className="text-[11px] text-muted-foreground">
                    {list.length} key{list.length !== 1 ? 's' : ''}
                  </span>
                  <div className="flex-1 h-px bg-border/60" />
                </div>

                {list.length === 0 ? (
                  <p className="text-[12px] text-muted-foreground/70 pl-5 italic">
                    No keys configured.
                  </p>
                ) : (
                  <Card className="!py-0 overflow-hidden">
                    <div className="divide-y divide-border/60">
                      {list.map((key) => (
                        <div
                          key={key.id}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-muted/40 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-wrap">
                            <span className="text-[13px] font-medium truncate">
                              {key.keyName}
                            </span>
                            <span className="text-[11px] text-muted-foreground font-mono px-2 py-0.5 rounded-md bg-muted/60 ring-1 ring-inset ring-border/60">
                              {key.maskedKey}
                            </span>
                            {key.isDefault && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] uppercase tracking-wider font-semibold bg-amber-500/12 text-amber-500 ring-1 ring-inset ring-amber-500/20">
                                default
                              </span>
                            )}
                          </div>
                          <DeleteApiKeyButton id={key.id} />
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {/* Section 3: Available Models reference */}
      <section id="available-models" className="space-y-3 scroll-mt-6">
        <div className="flex items-center gap-3">
          <Cpu className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Available Models
          </h2>
          <div className="flex-1 h-px bg-border/60" />
        </div>
        <p className="text-[12px] text-muted-foreground">
          Reference of model IDs you can paste into any agent or skill. Pricing is approximate.
        </p>

        {PROVIDERS.map((provider) => (
          <div key={provider.key} className="space-y-2">
            <div className="flex items-center gap-3">
              <div className={`h-2 w-2 rounded-full ${provider.dot}`} />
              <h3 className="text-[14px] font-semibold tracking-tight">{provider.name}</h3>
              <div className="flex-1 h-px bg-border/60" />
            </div>
            <Card className="!py-0 overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 border-b border-border/60">
                  <tr>
                    <th className="text-left px-4 py-2 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">
                      Model
                    </th>
                    <th className="text-left px-4 py-2 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">
                      ID
                    </th>
                    <th className="text-right px-4 py-2 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">
                      In / 1M
                    </th>
                    <th className="text-right px-4 py-2 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">
                      Out / 1M
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {provider.models.map((model) => (
                    <tr key={model.id} className="hover:bg-muted/30 transition-colors">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium">{model.label}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ring-1 ring-inset ${
                              TIER_CHIPS[model.tier] ??
                              'bg-muted/60 text-muted-foreground ring-border/60'
                            }`}
                          >
                            {model.tier}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <code className="text-[11px] text-muted-foreground font-mono">
                          {model.id}
                        </code>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-foreground/85 font-mono text-[12px]">
                        {model.inputPer1M}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-foreground/85 font-mono text-[12px]">
                        {model.outputPer1M}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        ))}
      </section>

      <p className="text-[11px] text-muted-foreground italic">
        Cached-token discounts apply where supported. See{' '}
        <Link href="/agents/help" className="text-primary hover:underline">
          documentation
        </Link>{' '}
        for full pricing details.
      </p>
    </div>
  )
}
