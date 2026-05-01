import { Card } from '@/components/ui/card'
import { Cpu, Sparkles } from 'lucide-react'
import Link from 'next/link'
import { getSystemDefaultLLMForAdmin } from '@/actions/agents/system-defaults'
import { SystemDefaultLLMForm } from './system-default-llm-form'

const PROVIDERS = [
  {
    name: 'Anthropic',
    key: 'ANTHROPIC',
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
    key: 'OPENAI',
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
    key: 'OPENROUTER',
    envVar: 'OPENROUTER_API_KEY',
    accent: 'bg-accent/12 text-accent ring-accent/20',
    dot: 'bg-accent',
    models: [
      { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4', tier: 'Anthropic', inputPer1M: '$3.00', outputPer1M: '$15.00' },
      { id: 'anthropic/claude-haiku-4', label: 'Claude Haiku 4', tier: 'Anthropic', inputPer1M: '$1.00', outputPer1M: '$5.00' },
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
}

export const dynamic = 'force-dynamic'

export default async function ModelsPage() {
  const systemDefault = await getSystemDefaultLLMForAdmin()
  return (
    <div className="mx-auto w-full max-w-[1100px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      {/* Header */}
      <div className="flex items-start gap-4 min-w-0">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
          <Cpu className="h-[19px] w-[19px]" strokeWidth={2} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
            <Sparkles className="h-3 w-3 text-primary" />
            <span>AI Agents · Reference</span>
          </p>
          <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
            Available Models
          </h1>
          <p className="text-sm text-muted-foreground">
            LLM providers and models available across the system. Configure API keys in{' '}
            <Link href="/agents/settings/api-keys" className="text-primary hover:underline font-medium">
              API Keys
            </Link>
            .
          </p>
        </div>
      </div>

      <SystemDefaultLLMForm
        defaultProvider={systemDefault.provider}
        defaultModel={systemDefault.model}
      />

      {PROVIDERS.map((provider) => (
        <section key={provider.key} className="space-y-3">
          <div className="flex items-center gap-3 flex-wrap">
            <div className={`h-2 w-2 rounded-full ${provider.dot}`} />
            <h2 className="text-[15px] font-semibold tracking-tight">{provider.name}</h2>
            <code className="text-[11px] bg-muted/60 ring-1 ring-inset ring-border/60 px-2 py-0.5 rounded-md font-mono text-muted-foreground">
              {provider.envVar}
            </code>
            <div className="flex-1 h-px bg-border/60" />
          </div>

          <Card className="!py-0 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 border-b border-border/60">
                <tr>
                  <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">Model</th>
                  <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">ID</th>
                  <th className="text-right px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">Input / 1M</th>
                  <th className="text-right px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">Output / 1M</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {provider.models.map((model) => (
                  <tr key={model.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-foreground">{model.label}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ring-1 ring-inset ${
                          TIER_CHIPS[model.tier] ?? 'bg-muted/60 text-muted-foreground ring-border/60'
                        }`}>
                          {model.tier}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <code className="text-[11px] text-muted-foreground font-mono">{model.id}</code>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-foreground/85 font-mono text-[12px]">{model.inputPer1M}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-foreground/85 font-mono text-[12px]">{model.outputPer1M}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </section>
      ))}

      <p className="text-xs text-muted-foreground italic">
        Prices are approximate and may not reflect current provider pricing. Cached-token discounts apply where supported.
      </p>
    </div>
  )
}
