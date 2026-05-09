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
      <Button onClick={() => setOpen(true)} className="gap-2 rounded-lg">
        <Plus className="h-4 w-4" />
        Add to Library
      </Button>
    )
  }

  return (
    <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-amber-500/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_16px_36px_-18px_oklch(0_0_0_/_0.5)] p-5 space-y-4">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-500/40 to-transparent" />
      <span aria-hidden className="pointer-events-none absolute -top-16 -right-16 h-36 w-36 rounded-full bg-amber-500/[0.08] blur-3xl" />

      <div className="relative flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25">
            <Plus className="h-[17px] w-[17px]" />
          </div>
          <h3 className="text-[15px] font-semibold tracking-tight">New library entry</h3>
        </div>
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

      <div className="relative grid gap-4 sm:grid-cols-2">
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

      <div className="relative space-y-1.5">
        <Label htmlFor="lib-body" className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Content</Label>
        <Textarea
          id="lib-body"
          placeholder="Paste the actual post / email / copy here. The agent will use this to match the client's voice."
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={10}
          className="scroll-modern"
        />
        <p className="text-[11px] text-muted-foreground">
          Tip: paste the final approved version. Agents call <code className="px-1 py-0.5 rounded bg-muted/85 dark:bg-card/40 ring-1 ring-inset ring-border/60 text-foreground/80 font-mono text-[10.5px]">getVoiceExamples</code> to load these when drafting matching content.
        </p>
      </div>

      <div className="relative flex justify-end gap-2">
        <Button onClick={handleSubmit} disabled={submitting} className="rounded-lg">
          {submitting ? 'Saving…' : 'Save to Library'}
        </Button>
      </div>
    </div>
  )
}
