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
import { updateGlobalAgent } from '@/actions/agents/composer-config'

type Provider = 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER'

interface Defaults {
  name: string
  role: string
  description: string | null
  avatarEmoji: string
  provider: Provider
  model: string
  temperature: number
  maxTokens: number
  systemPrompt: string
}

export function GlobalAgentForm({
  agentId,
  defaults,
}: {
  agentId: string
  defaults: Defaults
}) {
  const [name, setName] = useState(defaults.name)
  const [role, setRole] = useState(defaults.role)
  const [description, setDescription] = useState(defaults.description ?? '')
  const [avatarEmoji, setAvatarEmoji] = useState(defaults.avatarEmoji)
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
        await updateGlobalAgent(agentId, {
          name,
          role,
          description: description.trim() || null,
          avatarEmoji,
          provider,
          model,
          temperature,
          maxTokens,
          systemPrompt,
        })
        toast.success('Saved')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to save')
      }
    })
  }

  return (
    <form onSubmit={handleSubmit}>
      <Card className="!py-0 overflow-hidden">
        <div className="p-5 space-y-5">
          {/* Identity */}
          <div className="grid grid-cols-1 sm:grid-cols-[100px_1fr] gap-4">
            <div className="space-y-2">
              <Label htmlFor="avatarEmoji">Emoji</Label>
              <Input
                id="avatarEmoji"
                value={avatarEmoji}
                onChange={(e) => setAvatarEmoji(e.target.value)}
                maxLength={4}
                className="text-center text-2xl h-[42px]"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="name">Name</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="role">Role (one-line)</Label>
            <Input id="role" value={role} onChange={(e) => setRole(e.target.value)} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">Description (optional, shown in UI)</Label>
            <Textarea
              id="description"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          {/* Model config */}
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
              rows={10}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="font-mono text-[12.5px] leading-relaxed"
            />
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
