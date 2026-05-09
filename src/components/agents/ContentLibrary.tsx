'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Trash2, Pencil, Check, X, Library } from 'lucide-react'
import { deleteContentOutput, updateContentOutput } from '@/actions/agents/content'
import type { ContentOutput } from '@/types/agents'

interface Props {
  outputs: ContentOutput[]
}

function timeAgo(date: Date | string): string {
  const seconds = Math.floor((Date.now() - new Date(date).getTime()) / 1000)
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86400)}d ago`
}

function ContentCard({ output }: { output: ContentOutput }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [editText, setEditText] = useState(output.userEdits ?? output.body ?? '')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    const result = await updateContentOutput(output.id, { userEdits: editText })
    setSaving(false)
    if ('error' in result) { toast.error(result.error as string); return }
    toast.success('Saved')
    setEditing(false)
    router.refresh()
  }

  const handleDelete = async () => {
    if (!confirm('Delete this content?')) return
    setDeleting(true)
    const result = await deleteContentOutput(output.id)
    setDeleting(false)
    if ('error' in result) { toast.error(result.error as string); return }
    toast.success('Deleted')
    router.refresh()
  }

  const displayText = output.userEdits ?? output.body

  return (
    <div className="group relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-amber-500/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)] transition-shadow duration-200 hover:shadow-md">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-500/40 to-transparent" />
      <span aria-hidden className="pointer-events-none absolute -top-16 -right-16 h-36 w-36 rounded-full bg-amber-500/[0.08] blur-3xl" />

      <div className="relative p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-semibold text-[14px] truncate tracking-tight">{output.title}</h3>
              <span className="inline-flex items-center text-[10px] font-semibold uppercase tracking-[0.08em] px-2 py-0.5 rounded-full ring-1 ring-inset bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25">
                {output.contentType}
              </span>
              {output.userEdits && (
                <span className="inline-flex items-center text-[10px] font-semibold uppercase tracking-[0.08em] px-2 py-0.5 rounded-full ring-1 ring-inset bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25">
                  edited
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1 tabular-nums">{timeAgo(output.createdAt)}</p>
          </div>
          <div className="flex gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 hover:bg-primary/12 hover:text-primary"
              onClick={() => { setEditing(true); setEditText(displayText ?? '') }}
              title="Edit"
            >
              <Pencil className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-rose-500/70 hover:bg-rose-500/12 hover:text-rose-500"
              onClick={handleDelete}
              disabled={deleting}
              title="Delete"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        {editing ? (
          <div className="space-y-2">
            <Textarea
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              rows={8}
              className="font-mono text-sm scroll-modern"
            />
            <div className="flex gap-2">
              <Button size="sm" onClick={handleSave} disabled={saving}>
                <Check className="w-3.5 h-3.5 mr-1" />{saving ? 'Saving…' : 'Save'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                <X className="w-3.5 h-3.5 mr-1" />Cancel
              </Button>
            </div>
          </div>
        ) : displayText ? (
          <pre className="text-[12px] text-foreground/80 whitespace-pre-wrap font-sans line-clamp-6 bg-muted/85 dark:bg-card/40 ring-1 ring-inset ring-border/60 rounded-xl p-3 leading-relaxed">
            {displayText}
          </pre>
        ) : null}
      </div>
    </div>
  )
}

export function ContentLibrary({ outputs }: Props) {
  const [filter, setFilter] = useState<string>('all')

  const types = ['all', ...Array.from(new Set(outputs.map((o) => o.contentType)))]
  const filtered = filter === 'all' ? outputs : outputs.filter((o) => o.contentType === filter)

  if (outputs.length === 0) {
    return (
      <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-amber-500/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015]">
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-500/40 to-transparent" />
        <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-amber-500/[0.08] blur-3xl" />
        <div className="relative flex flex-col items-center text-center py-12 px-6">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25 mb-3">
            <Library className="h-5 w-5" />
          </div>
          <p className="text-sm font-semibold text-foreground">No content saved yet</p>
          <p className="text-[12px] text-muted-foreground mt-1 max-w-md leading-relaxed">
            Use <span className="text-foreground font-medium">Add to Library</span> above to paste in past social posts, emails, or ad copy. Agents will reference these to match the client&apos;s voice.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {types.length > 2 && (
        <div className="flex gap-1.5 flex-wrap">
          {types.map((t) => {
            const active = filter === t
            return (
              <button
                key={t}
                onClick={() => setFilter(t)}
                className={`text-[11px] font-medium px-3 py-1 rounded-full ring-1 ring-inset transition-colors ${
                  active
                    ? 'bg-primary/12 text-primary ring-primary/25'
                    : 'bg-muted/85 dark:bg-card/40 text-muted-foreground ring-border/60 hover:bg-muted hover:text-foreground'
                }`}
              >
                {t}
              </button>
            )
          })}
        </div>
      )}
      <div className="grid gap-3">
        {filtered.map((output) => (
          <ContentCard key={output.id} output={output} />
        ))}
      </div>
    </div>
  )
}
