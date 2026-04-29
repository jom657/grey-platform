import { getApiKeys } from '@/actions/agents/api-keys'
import { ApiKeyForm } from '@/components/agents/ApiKeyForm'
import { DeleteApiKeyButton } from '@/components/agents/DeleteApiKeyButton'
import { ShieldCheck } from 'lucide-react'

const PROVIDER_LABELS: Record<string, { label: string; color: string }> = {
  ANTHROPIC: { label: 'Anthropic', color: 'text-violet-300/80 bg-violet-500/10 border-violet-500/15' },
  OPENAI: { label: 'OpenAI', color: 'text-emerald-300/80 bg-emerald-500/10 border-emerald-500/15' },
  OPENROUTER: { label: 'OpenRouter', color: 'text-sky-300/80 bg-sky-500/10 border-sky-500/15' },
}

export default async function ApiKeysPage() {
  const keys = await getApiKeys()

  const byProvider = {
    ANTHROPIC: keys.filter((k) => k.provider === 'ANTHROPIC'),
    OPENAI: keys.filter((k) => k.provider === 'OPENAI'),
    OPENROUTER: keys.filter((k) => k.provider === 'OPENROUTER'),
  }

  return (
    <div className="p-8 space-y-10">
      {/* Header */}
      <div className="flex items-start gap-4">
        <div className="w-10 h-10 rounded-xl border border-white/08 bg-white/[0.04] flex items-center justify-center shrink-0">
          <ShieldCheck className="w-5 h-5 text-white/40" />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white/95">AI Provider API Keys</h1>
          <p className="text-sm text-white/40 mt-0.5">Keys are encrypted with AES-256-GCM and cannot be read back after saving.</p>
        </div>
      </div>

      {/* Add new key */}
      <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-6 space-y-3 max-w-xl">
        <h2 className="text-sm font-semibold text-white/70 uppercase tracking-wider">Add New Key</h2>
        <ApiKeyForm />
      </div>

      {/* Keys by provider */}
      <div className="space-y-8">
        {(['ANTHROPIC', 'OPENAI', 'OPENROUTER'] as const).map((provider) => {
          const meta = PROVIDER_LABELS[provider]
          return (
            <div key={provider} className="space-y-3">
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold uppercase tracking-wider border ${meta.color}`}>
                  {meta.label}
                </span>
                <span className="text-xs text-white/25">{byProvider[provider].length} key{byProvider[provider].length !== 1 ? 's' : ''}</span>
              </div>
              {byProvider[provider].length === 0 ? (
                <p className="text-sm text-white/25 pl-1">No keys configured.</p>
              ) : (
                <div className="space-y-2">
                  {byProvider[provider].map((key) => (
                    <div
                      key={key.id}
                      className="flex items-center justify-between px-4 py-3 rounded-lg border border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.035] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-sm font-medium text-white/80 truncate">{key.keyName}</span>
                        <span className="text-xs text-white/30 font-mono">{key.maskedKey}</span>
                        {key.isDefault && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] uppercase tracking-wider font-medium bg-amber-500/10 text-amber-300/70 border border-amber-500/15">
                            default
                          </span>
                        )}
                      </div>
                      <DeleteApiKeyButton id={key.id} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
