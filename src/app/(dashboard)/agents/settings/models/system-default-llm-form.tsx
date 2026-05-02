'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Lock } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { MODELS_BY_PROVIDER, PROVIDERS } from '@/lib/agents/model-constants'
import { updateSystemDefaultLLM } from '@/actions/agents/system-defaults'

type Provider = 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER'

export function SystemDefaultLLMForm({
  defaultProvider,
  defaultModel,
}: {
  defaultProvider: Provider
  defaultModel: string
}) {
  const [provider, setProvider] = useState<Provider>(defaultProvider)
  const [model, setModel] = useState<string>(defaultModel)
  const [pending, startTransition] = useTransition()

  const dirty = provider !== defaultProvider || model !== defaultModel

  function handleSave() {
    startTransition(async () => {
      try {
        await updateSystemDefaultLLM({ provider, model })
        toast.success('System default LLM updated')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to save')
      }
    })
  }

  return (
    <Card className="!py-0 overflow-hidden relative">
      <div
        className="pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-50 bg-primary/15"
        aria-hidden
      />
      <div className="relative p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shrink-0">
            <Lock className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
              System default LLM · Admin
            </p>
            <h2 className="text-[16px] font-semibold tracking-tight">Deepest fallback model</h2>
            <p className="text-[12px] text-muted-foreground mt-1">
              Used by skill execution when a skill has no provider/model override AND no
              attached agent. Most calls now resolve via the per-agent or per-skill record;
              this is the safety-net default.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="default-provider">Provider</Label>
            <Select
              value={provider}
              onValueChange={(v) => {
                const next = v as Provider
                setProvider(next)
                const first = MODELS_BY_PROVIDER[next]?.[0]?.value
                if (first) setModel(first)
              }}
            >
              <SelectTrigger id="default-provider" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROVIDERS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="default-model">Model</Label>
            <Select key={provider} value={model} onValueChange={setModel}>
              <SelectTrigger id="default-model" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(MODELS_BY_PROVIDER[provider] ?? []).map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button onClick={handleSave} disabled={pending || !dirty}>
            {pending ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </div>
    </Card>
  )
}
