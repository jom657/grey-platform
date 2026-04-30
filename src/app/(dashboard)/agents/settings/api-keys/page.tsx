import { getApiKeys } from '@/actions/agents/api-keys'
import { ApiKeyForm } from '@/components/agents/ApiKeyForm'
import { DeleteApiKeyButton } from '@/components/agents/DeleteApiKeyButton'
import { Card } from '@/components/ui/card'
import { ShieldCheck, Sparkles, KeyRound, Lock } from 'lucide-react'

const PROVIDER_LABELS: Record<string, { label: string; chip: string; dot: string }> = {
  ANTHROPIC: {
    label: 'Anthropic',
    chip: 'text-primary bg-primary/12 ring-primary/20',
    dot: 'bg-primary',
  },
  OPENAI: {
    label: 'OpenAI',
    chip: 'text-emerald-500 bg-emerald-500/12 ring-emerald-500/20',
    dot: 'bg-emerald-500',
  },
  OPENROUTER: {
    label: 'OpenRouter',
    chip: 'text-accent bg-accent/12 ring-accent/20',
    dot: 'bg-accent',
  },
}

export default async function ApiKeysPage() {
  const keys = await getApiKeys()

  const byProvider = {
    ANTHROPIC: keys.filter((k) => k.provider === 'ANTHROPIC'),
    OPENAI: keys.filter((k) => k.provider === 'OPENAI'),
    OPENROUTER: keys.filter((k) => k.provider === 'OPENROUTER'),
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
            <ShieldCheck className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>AI Agents · Credentials</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              Provider API Keys
            </h1>
            <p className="text-sm text-muted-foreground inline-flex items-center gap-1.5 max-w-prose">
              <Lock className="h-3.5 w-3.5 text-muted-foreground/80 shrink-0" />
              Encrypted with AES-256-GCM. Once saved, keys cannot be read back — only replaced.
            </p>
          </div>
        </div>
      </div>

      {/* Add new key */}
      <Card className="!py-0 relative overflow-hidden max-w-2xl">
        <div className="pointer-events-none absolute -top-16 -right-16 h-36 w-36 rounded-full bg-primary/12 blur-3xl" />
        <div className="relative p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold tracking-tight">Add New Key</h2>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Provide your provider key — encrypted at rest.
              </p>
            </div>
          </div>
          <ApiKeyForm />
        </div>
      </Card>

      {/* Keys by provider */}
      <div className="space-y-6 sm:space-y-8">
        {(['ANTHROPIC', 'OPENAI', 'OPENROUTER'] as const).map((provider) => {
          const meta = PROVIDER_LABELS[provider]
          const list = byProvider[provider]
          return (
            <div key={provider} className="space-y-3">
              <div className="flex items-center gap-3">
                <div className={`h-2 w-2 rounded-full ${meta.dot}`} />
                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold uppercase tracking-[0.08em] ring-1 ring-inset ${meta.chip}`}>
                  {meta.label}
                </span>
                <span className="text-xs text-muted-foreground">
                  {list.length} key{list.length !== 1 ? 's' : ''}
                </span>
                <div className="flex-1 h-px bg-border/60" />
              </div>

              {list.length === 0 ? (
                <p className="text-sm text-muted-foreground/70 pl-5 italic">No keys configured.</p>
              ) : (
                <Card className="!py-0 overflow-hidden">
                  <div className="divide-y divide-border/60">
                    {list.map((key) => (
                      <div
                        key={key.id}
                        className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 hover:bg-muted/40 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-wrap">
                          <span className="text-[13px] font-medium text-foreground truncate">{key.keyName}</span>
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
    </div>
  )
}
