import Link from 'next/link'
import { redirect } from 'next/navigation'
import {
  Settings,
  Sparkles,
  Cpu,
  Lock,
  KeyRound,
  ShieldCheck,
} from 'lucide-react'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { getApiKeys } from '@/actions/agents/api-keys'
import { ApiKeyForm } from '@/components/agents/ApiKeyForm'
import { DeleteApiKeyButton } from '@/components/agents/DeleteApiKeyButton'
import {
  getSystemDefaultLLMForAdmin,
  getSystemImageDefaultsForAdmin,
} from '@/actions/agents/system-defaults'
import { getSerpProviderSetting } from '@/actions/agents/serp-settings'
import { SystemDefaultLLMForm } from './models/system-default-llm-form'
import { SystemDefaultImageForm } from './models/system-default-image-form'
import { SerpProviderForm } from './models/serp-provider-form'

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
  {
    name: 'Google (image)',
    key: 'GOOGLE' as const,
    envVar: 'GOOGLE_GEMINI_API_KEY',
    accent: 'bg-amber-500/12 text-amber-500 ring-amber-500/20',
    dot: 'bg-amber-500',
    models: [
      { id: 'gemini-2.5-flash-image', label: 'Gemini 2.5 Flash Image (Nano Banana)', tier: 'Image', inputPer1M: '—', outputPer1M: '~$0.04 / image' },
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
  Image: 'bg-amber-500/12 text-amber-500 ring-amber-500/20',
  Meta: 'bg-accent/12 text-accent ring-accent/20',
}

export default async function AiSettingsPage() {
  // Admin-only — provider API keys live here. Managers get bounced
  // back to the agents home (the route is hidden from their sidebar).
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN') redirect('/agents')

  const [systemDefault, systemImageDefault, serpProvider, keys] = await Promise.all([
    getSystemDefaultLLMForAdmin(),
    getSystemImageDefaultsForAdmin(),
    getSerpProviderSetting(),
    getApiKeys(),
  ])
  // The system-default image enum allows GOOGLE | OPENAI only in the UI
  // (the DB enum accepts more values for text LLMs but those don't have
  // image-gen providers wired up). Narrow safely for the form prop type.
  const imageProvider: 'GOOGLE' | 'OPENAI' =
    systemImageDefault.provider === 'OPENAI' ? 'OPENAI' : 'GOOGLE'

  return (
    <div className="mx-auto w-full max-w-[1100px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-10">
      {/* Header */}
      <div className="flex items-start gap-4 min-w-0">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
          <Settings className="h-[19px] w-[19px]" strokeWidth={2} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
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
          href="#image-defaults"
          className="px-3 py-1.5 rounded-md ring-1 ring-inset ring-border/60 hover:bg-muted/40 hover:text-foreground text-muted-foreground transition-colors"
        >
          Image generation
        </a>
        <a
          href="#serp-provider"
          className="px-3 py-1.5 rounded-md ring-1 ring-inset ring-border/60 hover:bg-muted/40 hover:text-foreground text-muted-foreground transition-colors"
        >
          SERP provider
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
          // Narrow at the boundary — GOOGLE is image-only and shouldn't
          // be a valid LLM default; fall back to ANTHROPIC if it ever
          // leaked into this column.
          defaultProvider={
            systemDefault.provider === 'GOOGLE'
              ? 'ANTHROPIC'
              : (systemDefault.provider as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER')
          }
          defaultModel={systemDefault.model}
        />
      </section>

      {/* Section 1.5: Image Generation Defaults */}
      <section id="image-defaults" className="space-y-3 scroll-mt-6">
        <div className="flex items-center gap-3">
          <Cpu className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Image Generation
          </h2>
          <div className="flex-1 h-px bg-border/60" />
        </div>
        <SystemDefaultImageForm
          defaultProvider={imageProvider}
          defaultModel={systemImageDefault.model}
          driveParentFolderId={systemImageDefault.driveParentFolderId}
        />
      </section>

      {/* Section 1.7: SERP Provider */}
      <section id="serp-provider" className="space-y-3 scroll-mt-6">
        <div className="flex items-center gap-3">
          <Cpu className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            SERP Provider
          </h2>
          <div className="flex-1 h-px bg-border/60" />
        </div>
        <SerpProviderForm defaultProvider={serpProvider} />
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
          <Lock className="h-3 w-3 text-muted-foreground shrink-0" />
          Encrypted with AES-256-GCM. Once saved, keys cannot be read back — only replaced.
        </p>

        <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]">
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
          <span aria-hidden className="pointer-events-none absolute -top-16 -right-16 h-36 w-36 rounded-full bg-primary/12 blur-3xl" />
          <div className="relative p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
                <KeyRound className="h-[17px] w-[17px]" />
              </div>
              <div>
                <h3 className="text-[15px] font-semibold tracking-tight">Add new key</h3>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Provide your provider key — encrypted at rest.
                </p>
              </div>
            </div>
            <ApiKeyForm />
          </div>
        </div>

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
                  <p className="text-[12px] text-muted-foreground pl-5 italic">
                    No keys configured.
                  </p>
                ) : (
                  <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-card dark:bg-[oklch(0.205_0.020_250)]">
                    <div className="divide-y divide-border/40">
                      {list.map((key) => (
                        <div
                          key={key.id}
                          className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/30 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-wrap">
                            <span className="text-[13px] font-medium truncate">
                              {key.keyName}
                            </span>
                            <span className="text-[11px] text-muted-foreground font-mono px-2 py-0.5 rounded-md bg-muted/85 dark:bg-card/40 ring-1 ring-inset ring-border/60">
                              {key.maskedKey}
                            </span>
                            {key.isDefault && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] uppercase tracking-wider font-semibold bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25">
                                default
                              </span>
                            )}
                          </div>
                          <DeleteApiKeyButton id={key.id} />
                        </div>
                      ))}
                    </div>
                  </div>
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
            <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]">
              <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
              <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl" />

              <table className="relative w-full text-sm">
                <thead>
                  <tr className="relative bg-gradient-to-b from-primary/[0.05] via-muted/30 to-transparent border-b border-border/50 [&_th]:h-10 [&_th+th]:border-l [&_th+th]:border-foreground/[0.04]">
                    <th className="text-left px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">
                      Model
                    </th>
                    <th className="text-left px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">
                      ID
                    </th>
                    <th className="text-right px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">
                      In / 1M
                    </th>
                    <th className="text-right px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">
                      Out / 1M
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {provider.models.map((model) => (
                    <tr
                      key={model.id}
                      className="border-b border-border/30 last:border-0 transition-colors hover:bg-muted/30"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-[13px]">{model.label}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ring-1 ring-inset ${
                              TIER_CHIPS[model.tier] ??
                              'bg-muted/60 text-muted-foreground ring-border/60'
                            }`}
                          >
                            {model.tier}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <code className="text-[11px] text-muted-foreground font-mono">
                          {model.id}
                        </code>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-foreground/85 font-mono text-[12px]">
                        {model.inputPer1M}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-foreground/85 font-mono text-[12px]">
                        {model.outputPer1M}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
