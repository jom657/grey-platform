'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { ImageIcon } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { updateSystemImageDefaults } from '@/actions/agents/system-defaults'

type ImageProvider = 'GOOGLE' | 'OPENAI'

// Curated catalog of image-generation models. Keep this list short — these
// are the models the agent tool actually wires up to providers in
// src/lib/agents/image-gen/providers/. Adding a new model means adding
// support in the corresponding provider client too.
const IMAGE_MODELS: Record<ImageProvider, Array<{ value: string; label: string }>> = {
  GOOGLE: [
    { value: 'gemini-2.5-flash-image', label: 'Gemini 2.5 Flash Image (Nano Banana)' },
  ],
  OPENAI: [
    { value: 'gpt-image-1', label: 'gpt-image-1 (newest, photoreal)' },
    { value: 'dall-e-3', label: 'DALL·E 3 (legacy)' },
  ],
}

export function SystemDefaultImageForm({
  defaultProvider,
  defaultModel,
  driveParentFolderId,
}: {
  defaultProvider: ImageProvider
  defaultModel: string
  driveParentFolderId: string | null
}) {
  const [provider, setProvider] = useState<ImageProvider>(defaultProvider)
  const [model, setModel] = useState<string>(defaultModel)
  const [folderId, setFolderId] = useState<string>(driveParentFolderId ?? '')
  const [pending, startTransition] = useTransition()

  const dirty =
    provider !== defaultProvider ||
    model !== defaultModel ||
    folderId.trim() !== (driveParentFolderId ?? '')

  function handleSave() {
    startTransition(async () => {
      try {
        await updateSystemImageDefaults({
          provider,
          model,
          driveParentFolderId: folderId.trim() || null,
        })
        toast.success('System default image model updated')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to save')
      }
    })
  }

  return (
    <Card className="!py-0 overflow-hidden relative">
      <div
        className="pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-50 bg-amber-500/15"
        aria-hidden
      />
      <div className="relative p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/12 text-amber-500 ring-1 ring-inset ring-amber-500/25 shrink-0">
            <ImageIcon className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
              System default image model · Admin
            </p>
            <h2 className="text-[16px] font-semibold tracking-tight">
              Image generation defaults
            </h2>
            <p className="text-[12px] text-muted-foreground mt-1">
              Used by the <code>generate_image</code> agent tool when an agent has image
              generation enabled but no provider/model override. Generated images are
              auto-saved to a per-project subfolder under the Drive parent below.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="image-default-provider">Provider</Label>
            <Select
              value={provider}
              onValueChange={(v) => {
                const next = v as ImageProvider
                setProvider(next)
                const first = IMAGE_MODELS[next]?.[0]?.value
                if (first) setModel(first)
              }}
            >
              <SelectTrigger id="image-default-provider" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="GOOGLE">Google (Gemini)</SelectItem>
                <SelectItem value="OPENAI">OpenAI</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="image-default-model">Model</Label>
            <Select key={provider} value={model} onValueChange={setModel}>
              <SelectTrigger id="image-default-model" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(IMAGE_MODELS[provider] ?? []).map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="drive-parent-folder-id">
            Drive parent folder ID (AI images)
          </Label>
          <Input
            id="drive-parent-folder-id"
            value={folderId}
            onChange={(e) => setFolderId(e.target.value)}
            placeholder="Leave blank to use Drive root"
            className="font-mono text-[12px]"
          />
          <p className="text-[11px] text-muted-foreground">
            Per-project subfolders are auto-created inside this folder. Intentionally
            separate from the attachment root so AI-generated images don&apos;t mix with
            task files. Paste the folder ID from the Drive URL — falls back to{' '}
            <code className="text-foreground/80">
              GOOGLE_DRIVE_AI_IMAGES_PARENT_FOLDER_ID
            </code>{' '}
            env var, then Drive root.
          </p>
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
