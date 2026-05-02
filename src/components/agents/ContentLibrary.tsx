'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Trash2, Pencil, Check, X } from 'lucide-react'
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
    <div className="border rounded-lg p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-medium text-sm truncate">{output.title}</h3>
            <Badge variant="outline" className="text-xs shrink-0">{output.contentType}</Badge>
            {output.userEdits && (
              <Badge variant="secondary" className="text-xs shrink-0">edited</Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{timeAgo(output.createdAt)}</p>
        </div>
        <div className="flex gap-1 shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => { setEditing(true); setEditText(displayText ?? '') }}
            title="Edit"
          >
            <Pencil className="w-3.5 h-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-destructive hover:text-destructive"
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
            className="font-mono text-sm"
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
        <pre className="text-xs text-muted-foreground whitespace-pre-wrap font-sans line-clamp-6 bg-muted/40 rounded p-3">
          {displayText}
        </pre>
      ) : null}
    </div>
  )
}

export function ContentLibrary({ outputs }: Props) {
  const [filter, setFilter] = useState<string>('all')

  const types = ['all', ...Array.from(new Set(outputs.map((o) => o.contentType)))]
  const filtered = filter === 'all' ? outputs : outputs.filter((o) => o.contentType === filter)

  if (outputs.length === 0) {
    return (
      <div className="border rounded-lg p-10 text-center text-muted-foreground text-sm space-y-1">
        <p>No content saved yet.</p>
        <p className="text-xs">
          Use <span className="text-foreground font-medium">Add to Library</span> above to paste in past social posts, emails, or ad copy. Agents will reference these to match the client&apos;s voice.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {types.length > 2 && (
        <div className="flex gap-2 flex-wrap">
          {types.map((t) => (
            <button
              key={t}
              onClick={() => setFilter(t)}
              className={`text-xs px-3 py-1 rounded-full border transition-colors ${
                filter === t
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'hover:bg-muted'
              }`}
            >
              {t}
            </button>
          ))}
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
