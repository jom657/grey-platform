'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { BookmarkPlus, Check } from 'lucide-react'
import {
  Popover, PopoverTrigger, PopoverContent,
} from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createContentOutput } from '@/actions/agents/content'

const PRESET_TYPES = [
  { value: 'social_post', label: 'Social post' },
  { value: 'email_copy', label: 'Email copy' },
  { value: 'blog_post', label: 'Blog post' },
  { value: 'ad_copy', label: 'Ad copy' },
  { value: 'landing_page_copy', label: 'Landing page' },
  { value: 'sms_text', label: 'SMS / text' },
] as const

interface Props {
  clientId: string
  agentId: string
  conversationId?: string | null
  body: string
}

function suggestTitle(body: string): string {
  const firstLine = body.split('\n').find((l) => l.trim().length > 0) ?? ''
  const stripped = firstLine.replace(/^[#*\-`>\s]+/, '').trim()
  return stripped.slice(0, 80) || 'Untitled'
}

export function SaveToLibraryButton({ clientId, agentId, conversationId, body }: Props) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState(() => suggestTitle(body))
  const [contentType, setContentType] = useState<string>('social_post')
  const [customType, setCustomType] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const handleSave = async () => {
    const finalType = contentType === '__custom__' ? customType.trim() : contentType
    if (!title.trim()) return toast.error('Title required')
    if (!finalType) return toast.error('Content type required')

    setSaving(true)
    try {
      await createContentOutput({
        clientId,
        agentId,
        conversationId: conversationId ?? undefined,
        contentType: finalType,
        title: title.trim(),
        body,
      })
      toast.success('Saved to library')
      setSaved(true)
      setOpen(false)
      setTimeout(() => setSaved(false), 2500)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (v) setTitle(suggestTitle(body)) }}>
      <PopoverTrigger asChild>
        <button
          className="p-1 rounded hover:bg-muted/70 transition-colors text-muted-foreground hover:text-foreground"
          title="Save to Content Library"
        >
          {saved ? <Check className="h-3 w-3 text-emerald-500" /> : <BookmarkPlus className="h-3 w-3" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3 p-3">
        <div className="space-y-1">
          <p className="text-xs font-semibold">Save to Content Library</p>
          <p className="text-[11px] text-muted-foreground">
            Saved entries become voice references for future drafts of this type.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="save-title" className="text-[11px]">Title</Label>
          <Input
            id="save-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="h-8 text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="save-type" className="text-[11px]">Content type</Label>
          <select
            id="save-type"
            value={contentType}
            onChange={(e) => setContentType(e.target.value)}
            className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {PRESET_TYPES.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
            <option value="__custom__">Other (custom)…</option>
          </select>
          {contentType === '__custom__' && (
            <Input
              placeholder="custom_type_slug"
              value={customType}
              onChange={(e) => setCustomType(e.target.value.replace(/\s+/g, '_').toLowerCase())}
              className="h-8 text-xs"
            />
          )}
        </div>

        <div className="flex justify-end gap-1.5 pt-1">
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)} className="h-7 text-xs">
            Cancel
          </Button>
          <Button size="sm" onClick={handleSave} disabled={saving} className="h-7 text-xs">
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
