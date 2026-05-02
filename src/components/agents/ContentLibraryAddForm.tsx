'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Plus } from 'lucide-react'
import { createContentOutput } from '@/actions/agents/content'

const PRESET_TYPES = [
  { value: 'social_post', label: 'Social post' },
  { value: 'email_copy', label: 'Email copy' },
  { value: 'blog_post', label: 'Blog post' },
  { value: 'ad_copy', label: 'Ad copy' },
  { value: 'landing_page_copy', label: 'Landing page copy' },
  { value: 'sms_text', label: 'SMS / text' },
] as const

interface Props {
  clientId: string
}

export function ContentLibraryAddForm({ clientId }: Props) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [contentType, setContentType] = useState<string>('social_post')
  const [customType, setCustomType] = useState('')
  const [body, setBody] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const reset = () => {
    setTitle('')
    setContentType('social_post')
    setCustomType('')
    setBody('')
  }

  const handleSubmit = async () => {
    const finalType = contentType === '__custom__' ? customType.trim() : contentType
    if (!title.trim()) return toast.error('Title is required')
    if (!finalType) return toast.error('Content type is required')
    if (!body.trim()) return toast.error('Body is required')

    setSubmitting(true)
    try {
      await createContentOutput({
        clientId,
        contentType: finalType,
        title: title.trim(),
        body: body.trim(),
      })
      toast.success('Added to library')
      reset()
      setOpen(false)
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save')
    } finally {
      setSubmitting(false)
    }
  }

  if (!open) {
    return (
      <Button onClick={() => setOpen(true)} className="gap-2">
        <Plus className="h-4 w-4" />
        Add to Library
      </Button>
    )
  }

  return (
    <div className="rounded-2xl border border-border/60 bg-card/40 p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold tracking-tight">New library entry</h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            reset()
            setOpen(false)
          }}
        >
          Cancel
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="lib-title" className="text-xs">Title</Label>
          <Input
            id="lib-title"
            placeholder="e.g. Spring promo Facebook post"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="lib-type" className="text-xs">Content type</Label>
          <select
            id="lib-type"
            value={contentType}
            onChange={(e) => setContentType(e.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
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
              className="mt-2"
            />
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="lib-body" className="text-xs">Content</Label>
        <Textarea
          id="lib-body"
          placeholder="Paste the actual post / email / copy here. The agent will use this to match the client's voice."
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={10}
        />
        <p className="text-[11px] text-muted-foreground">
          Tip: paste the final approved version. Agents call <code className="px-1 py-0.5 rounded bg-muted text-foreground/80">getVoiceExamples</code> to load these when drafting matching content.
        </p>
      </div>

      <div className="flex justify-end gap-2">
        <Button onClick={handleSubmit} disabled={submitting}>
          {submitting ? 'Saving…' : 'Save to Library'}
        </Button>
      </div>
    </div>
  )
}
