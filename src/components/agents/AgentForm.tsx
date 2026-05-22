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
import { createAgent, createGlobalAgent, updateAgent } from '@/actions/agents/agents'
import { MODELS_BY_PROVIDER, PROVIDERS } from '@/lib/agents/model-constants'
import { EmojiPicker } from './EmojiPicker'
import type { Agent } from '@/types/agents'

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
  enableToolUse: z.boolean(),
  enableImageGen: z.boolean(),
  imageProviderOverride: z.enum(['GOOGLE', 'OPENAI']).nullable(),
  imageModelOverride: z.string().nullable(),
})

// Per-provider catalog of image-generation models. Mirrors the catalog in
// system-default-image-form.tsx — kept duplicated here so this form is
// self-contained.
const IMAGE_MODELS_BY_PROVIDER: Record<
  'GOOGLE' | 'OPENAI',
  Array<{ value: string; label: string }>
> = {
  GOOGLE: [
    { value: 'gemini-2.5-flash-image', label: 'Gemini 2.5 Flash Image (Nano Banana)' },
  ],
  OPENAI: [
    { value: 'gpt-image-1', label: 'gpt-image-1 (newest)' },
    { value: 'dall-e-3', label: 'DALL·E 3 (legacy)' },
  ],
}

type FormData = z.infer<typeof schema>

interface Props {
  // Per-client agent form: pass clientId. Global agent form: omit
  // clientId entirely (creates with clientId=null, lists at /agents/global).
  clientId?: string
  agent?: Agent
}

export function AgentForm({ clientId, agent }: Props) {
  const isGlobal = !clientId && !agent?.clientId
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
          enableToolUse: agent.enableToolUse,
          enableImageGen: agent.enableImageGen ?? false,
          imageProviderOverride:
            (agent.imageProviderOverride as 'GOOGLE' | 'OPENAI' | null) ?? null,
          imageModelOverride: agent.imageModelOverride ?? null,
        }
      : {
          avatarEmoji: '🤖',
          provider: 'ANTHROPIC',
          model: 'claude-sonnet-4-6',
          temperature: 1.0,
          maxTokens: 4096,
          enableMemory: true,
          enableRag: true,
          enableToolUse: true,
          enableImageGen: false,
          imageProviderOverride: null,
          imageModelOverride: null,
        },
  })

  const enableMemory = watch('enableMemory')
  const enableRag = watch('enableRag')
  const enableToolUse = watch('enableToolUse')
  const enableImageGen = watch('enableImageGen')
  const imageProviderOverride = watch('imageProviderOverride')
  const imageModelOverride = watch('imageModelOverride')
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
      : isGlobal
        ? await createGlobalAgent(data)
        : await createAgent(clientId!, data)

    if ('error' in result) {
      toast.error(result.error as string)
      return
    }

    toast.success(agent ? 'Agent updated' : 'Agent created')

    // Route back to wherever this form was used. Per-client agents land
    // on the agent's chat page; global agents go back to the global list
    // (the only place admins manage them today).
    const newAgentId = 'agent' in result ? result.agent.id : ''
    if (agent) {
      router.push(
        agent.clientId
          ? `/agents/clients/${agent.clientId}/agents/${agent.id}`
          : `/agents/global/${agent.id}/settings`,
      )
    } else if (isGlobal) {
      router.push(`/agents/global/${newAgentId}/settings`)
    } else {
      router.push(`/agents/clients/${clientId}/agents/${newAgentId}`)
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)] p-5 sm:p-6 space-y-5 max-w-3xl">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
      <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl" />
      <div className="relative space-y-5">
      <div className="space-y-1">
        <Label htmlFor="name">Name *</Label>
        <Input id="name" {...register('name')} placeholder="Content Writer" />
        {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
      </div>
      <div className="space-y-1">
        <Label>Emoji</Label>
        <EmojiPicker
          value={watch('avatarEmoji') ?? '🤖'}
          onChange={(v) => setValue('avatarEmoji', v, { shouldDirty: true })}
        />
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

      <div className="space-y-3">
        <div className="flex items-start gap-3">
          <Switch
            id="enableRag"
            checked={enableRag}
            onCheckedChange={(v) => setValue('enableRag', v)}
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <Label htmlFor="enableRag" className="cursor-pointer">RAG (Knowledge Base)</Label>
            <p className="text-[12px] text-muted-foreground">
              Pull facts from this client&apos;s uploaded documents at chat time.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Switch
            id="enableMemory"
            checked={enableMemory}
            onCheckedChange={(v) => setValue('enableMemory', v)}
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <Label htmlFor="enableMemory" className="cursor-pointer">Memory</Label>
            <p className="text-[12px] text-muted-foreground">
              Remember preferences, corrections, and brand rules across conversations.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Switch
            id="enableToolUse"
            checked={enableToolUse}
            onCheckedChange={(v) => setValue('enableToolUse', v)}
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <Label htmlFor="enableToolUse" className="cursor-pointer">Agentic tools</Label>
            <p className="text-[12px] text-muted-foreground">
              Let the agent search the web, read project tasks, and create or update them
              during chat. Turn off for chat-only personas.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Switch
            id="enableImageGen"
            checked={enableImageGen}
            onCheckedChange={(v) => setValue('enableImageGen', v)}
            className="mt-0.5"
            disabled={!enableToolUse}
          />
          <div className="space-y-0.5 flex-1 min-w-0">
            <Label htmlFor="enableImageGen" className="cursor-pointer">
              Image generation
            </Label>
            <p className="text-[12px] text-muted-foreground">
              Allow this agent to call <code>generate_image</code> mid-chat. Images save
              to the project&apos;s AI-images Drive folder (auto-created).{' '}
              {!enableToolUse && (
                <span className="text-amber-600 dark:text-amber-300">
                  Requires &ldquo;Agentic tools&rdquo; above.
                </span>
              )}
            </p>
            {enableImageGen && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg border border-dashed border-border/60 bg-muted/30">
                <div className="space-y-1">
                  <Label className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    Image provider
                  </Label>
                  <Select
                    value={imageProviderOverride ?? 'system'}
                    onValueChange={(v) => {
                      if (v === 'system') {
                        setValue('imageProviderOverride', null)
                        setValue('imageModelOverride', null)
                      } else {
                        const next = v as 'GOOGLE' | 'OPENAI'
                        setValue('imageProviderOverride', next)
                        const firstModel = IMAGE_MODELS_BY_PROVIDER[next][0]?.value
                        if (firstModel) setValue('imageModelOverride', firstModel)
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="system">Use system default</SelectItem>
                      <SelectItem value="GOOGLE">Google (Gemini)</SelectItem>
                      <SelectItem value="OPENAI">OpenAI</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    Image model
                  </Label>
                  <Select
                    key={imageProviderOverride ?? 'system'}
                    value={imageModelOverride ?? 'system'}
                    onValueChange={(v) =>
                      setValue('imageModelOverride', v === 'system' ? null : v)
                    }
                    disabled={!imageProviderOverride}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Use system default" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="system">Use system default</SelectItem>
                      {imageProviderOverride &&
                        IMAGE_MODELS_BY_PROVIDER[imageProviderOverride].map((m) => (
                          <SelectItem key={m.value} value={m.value}>
                            {m.label}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {!agent && (
        <p className="rounded-lg border border-dashed border-border/60 bg-muted/30 px-3 py-2 text-[12px] text-muted-foreground">
          <span className="font-medium text-foreground">Tip:</span> after creating, open
          this agent&apos;s <span className="text-foreground font-medium">Settings</span> tab
          to attach skills (custom prompts or HTTP integrations the agent can call during chat).
        </p>
      )}

      <Button type="submit" disabled={isSubmitting} className="rounded-lg">
        {isSubmitting ? 'Saving...' : agent ? 'Update Agent' : 'Create Agent'}
      </Button>
      </div>
    </form>
  )
}
