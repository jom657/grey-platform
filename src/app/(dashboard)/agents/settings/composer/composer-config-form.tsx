'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { updateComposerAgent } from '@/actions/agents/composer-config'

type Provider = 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER'

interface Defaults {
  provider: Provider
  model: string
  temperature: number
  maxTokens: number
  systemPrompt: string
}

export function ComposerConfigForm({
  agentId,
  defaults,
}: {
  agentId: string
  defaults: Defaults
}) {
  const [provider, setProvider] = useState<Provider>(defaults.provider)
  const [model, setModel] = useState(defaults.model)
  const [temperature, setTemperature] = useState(defaults.temperature)
  const [maxTokens, setMaxTokens] = useState(defaults.maxTokens)
  const [systemPrompt, setSystemPrompt] = useState(defaults.systemPrompt)
  const [pending, startTransition] = useTransition()

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      try {
        await updateComposerAgent({ provider, model, temperature, maxTokens, systemPrompt })
        toast.success('Composer config saved')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to save')
      }
    })
  }

  return (
    <form onSubmit={handleSubmit}>
      <Card className="!py-0 overflow-hidden">
        <div className="p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="provider">Provider</Label>
              <Select value={provider} onValueChange={(v) => setProvider(v as Provider)}>
                <SelectTrigger id="provider" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ANTHROPIC">Anthropic</SelectItem>
                  <SelectItem value="OPENAI">OpenAI</SelectItem>
                  <SelectItem value="OPENROUTER">OpenRouter</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="model">Model ID</Label>
              <Input
                id="model"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. claude-haiku-4-5-20251001"
                className="font-mono text-[13px]"
              />
              <p className="text-[11px] text-muted-foreground">
                Any valid model ID for the selected provider. See{' '}
                <a href="/agents/settings/models" className="text-primary hover:underline">
                  available models
                </a>
                .
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="temperature">Temperature ({temperature.toFixed(1)})</Label>
              <Input
                id="temperature"
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={temperature}
                onChange={(e) => setTemperature(parseFloat(e.target.value))}
              />
              <p className="text-[11px] text-muted-foreground">
                Lower = more deterministic. Recommended 0.2–0.4 for client comms.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="maxTokens">Max output tokens</Label>
              <Input
                id="maxTokens"
                type="number"
                min={256}
                max={32000}
                step={128}
                value={maxTokens}
                onChange={(e) => setMaxTokens(parseInt(e.target.value, 10) || 2048)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="systemPrompt">System prompt</Label>
            <Textarea
              id="systemPrompt"
              rows={8}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="The agent's voice, role, and constraints…"
              className="font-mono text-[12.5px] leading-relaxed"
            />
            <p className="text-[11px] text-muted-foreground">
              Applied to the final-assembly LLM call. The categorizer and pattern-selector
              calls have their own task-specific prompts and use only the model/temperature
              settings above.
            </p>
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t bg-muted/30">
          <p className="text-[11px] text-muted-foreground">
            Agent ID: <code className="font-mono">{agentId}</code>
          </p>
          <Button type="submit" disabled={pending}>
            {pending ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </Card>
    </form>
  )
}
