'use client'

import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { createAgent, updateAgent } from '@/actions/agents/agents'
import type { Agent } from '@/types/agents'

const MODELS_BY_PROVIDER: Record<string, { value: string; label: string }[]> = {
  ANTHROPIC: [
    { value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 (Recommended)' },
    { value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5 (Fast & cheap)' },
    { value: 'claude-opus-4-7', label: 'Claude Opus 4.7 (Most capable)' },
  ],
  OPENAI: [
    { value: 'gpt-4.1', label: 'GPT-4.1 (Recommended)' },
    { value: 'gpt-4.1-mini', label: 'GPT-4.1 Mini (Fast & cheap)' },
    { value: 'gpt-4o', label: 'GPT-4o' },
    { value: 'gpt-4o-mini', label: 'GPT-4o Mini' },
    { value: 'o3-mini', label: 'o3-mini (Reasoning)' },
  ],
  OPENROUTER: [
    { value: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4 (via OpenRouter)' },
    { value: 'anthropic/claude-haiku-4', label: 'Claude Haiku 4 (via OpenRouter)' },
    { value: 'openai/gpt-4o', label: 'GPT-4o (via OpenRouter)' },
    { value: 'openai/gpt-4.1', label: 'GPT-4.1 (via OpenRouter)' },
    { value: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro (via OpenRouter)' },
    { value: 'google/gemini-2.0-flash', label: 'Gemini 2.0 Flash (via OpenRouter)' },
    { value: 'meta-llama/llama-4-maverick', label: 'Llama 4 Maverick (via OpenRouter)' },
  ],
}

const PROVIDERS = [
  { value: 'ANTHROPIC', label: 'Anthropic' },
  { value: 'OPENAI', label: 'OpenAI' },
  { value: 'OPENROUTER', label: 'OpenRouter' },
]

const schema = z.object({
  name: z.string().min(1, 'Name is required').max(100),
  role: z.string().min(1, 'Role is required').max(200),
  description: z.string().max(2000).optional(),
  systemPrompt: z.string().min(1, 'System prompt is required'),
  avatarEmoji: z.string().max(8),
  provider: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']),
  model: z.string().min(1, 'Model is required'),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(256).max(32000),
  enableMemory: z.boolean(),
  enableRag: z.boolean(),
})

type FormData = z.infer<typeof schema>

interface Props {
  clientId: string
  agent?: Agent
}

export function AgentForm({ clientId, agent }: Props) {
  const router = useRouter()
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: agent
      ? {
          name: agent.name,
          role: agent.role,
          description: agent.description ?? '',
          systemPrompt: agent.systemPrompt,
          avatarEmoji: agent.avatarEmoji ?? '🤖',
          provider: (agent.provider as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER') ?? 'ANTHROPIC',
          model: agent.model,
          temperature: agent.temperature,
          maxTokens: agent.maxTokens,
          enableMemory: agent.enableMemory,
          enableRag: agent.enableRag,
        }
      : {
          avatarEmoji: '🤖',
          provider: 'ANTHROPIC',
          model: 'claude-sonnet-4-6',
          temperature: 1.0,
          maxTokens: 4096,
          enableMemory: true,
          enableRag: true,
        },
  })

  const enableMemory = watch('enableMemory')
  const enableRag = watch('enableRag')
  const selectedProvider = watch('provider')
  const modelsForProvider = MODELS_BY_PROVIDER[selectedProvider] ?? MODELS_BY_PROVIDER.ANTHROPIC

  const handleProviderChange = (p: string) => {
    setValue('provider', p as FormData['provider'])
    const firstModel = MODELS_BY_PROVIDER[p]?.[0]?.value
    if (firstModel) setValue('model', firstModel)
  }

  const onSubmit = async (data: FormData) => {
    const result = agent
      ? await updateAgent(agent.id, data)
      : await createAgent(clientId, { ...data, enableToolUse: true })

    if ('error' in result) {
      toast.error(result.error as string)
      return
    }

    toast.success(agent ? 'Agent updated' : 'Agent created')
    router.push(
      agent
        ? `/agents/clients/${clientId}/agents/${agent.id}`
        : `/agents/clients/${clientId}/agents/${'agent' in result ? result.agent.id : ''}`
    )
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-5 max-w-2xl">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label htmlFor="name">Name *</Label>
          <Input id="name" {...register('name')} placeholder="Content Writer" />
          {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="avatarEmoji">Emoji</Label>
          <Input id="avatarEmoji" {...register('avatarEmoji')} className="w-20" />
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="role">Role *</Label>
        <Input id="role" {...register('role')} placeholder="Senior Content Strategist" />
        {errors.role && <p className="text-xs text-destructive">{errors.role.message}</p>}
      </div>

      <div className="space-y-1">
        <Label htmlFor="description">Description</Label>
        <Input id="description" {...register('description')} placeholder="Short description of what this agent does" />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label>Provider *</Label>
          <Select
            defaultValue={agent?.provider ?? 'ANTHROPIC'}
            onValueChange={handleProviderChange}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROVIDERS.map((p) => (
                <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label>Model *</Label>
          <Select
            key={selectedProvider}
            defaultValue={agent?.model ?? 'claude-sonnet-4-6'}
            onValueChange={(v) => setValue('model', v)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {modelsForProvider.map((m) => (
                <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {errors.model && <p className="text-xs text-destructive">{errors.model.message}</p>}
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="systemPrompt">System Prompt *</Label>
        <Textarea
          id="systemPrompt"
          {...register('systemPrompt')}
          rows={8}
          placeholder="You are an expert content writer specializing in..."
          className="font-mono text-sm"
        />
        {errors.systemPrompt && (
          <p className="text-xs text-destructive">{errors.systemPrompt.message}</p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label htmlFor="temperature">Temperature (0–2)</Label>
          <Input
            id="temperature"
            type="number"
            step="0.1"
            min="0"
            max="2"
            {...register('temperature', { valueAsNumber: true })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="maxTokens">Max Output Tokens</Label>
          <Input id="maxTokens" type="number" min="256" max="32000" {...register('maxTokens', { valueAsNumber: true })} />
        </div>
      </div>

      <div className="flex gap-6">
        <div className="flex items-center gap-2">
          <Switch
            id="enableRag"
            checked={enableRag}
            onCheckedChange={(v) => setValue('enableRag', v)}
          />
          <Label htmlFor="enableRag">RAG (Knowledge Base)</Label>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            id="enableMemory"
            checked={enableMemory}
            onCheckedChange={(v) => setValue('enableMemory', v)}
          />
          <Label htmlFor="enableMemory">Memory</Label>
        </div>
      </div>

      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Saving...' : agent ? 'Update Agent' : 'Create Agent'}
      </Button>
    </form>
  )
}
