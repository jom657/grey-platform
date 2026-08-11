'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Eye, Pencil, FileText } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { getClientAiContext, updateClientAiContext } from '@/actions/clients'

// Readable prose treatment for the context markdown. Tailwind v4's reset
// strips default heading/list styling, so every element is mapped explicitly.
const MD_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="mb-2 mt-1 border-b border-border/50 pb-1.5 text-[15px] font-bold tracking-tight">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-1.5 mt-5 text-[11px] font-semibold uppercase tracking-wide text-primary">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mb-1 mt-3 text-[13px] font-semibold text-foreground">{children}</h3>
  ),
  p: ({ children }) => (
    <p className="my-1.5 text-[13px] leading-relaxed text-foreground/90">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="my-1.5 list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-foreground/90">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-1.5 list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-foreground/90">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-0.5 marker:text-muted-foreground">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  a: ({ children, href }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
    >
      {children}
    </a>
  ),
  hr: () => <hr className="my-4 border-border/60" />,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-border pl-3 text-[13px] italic text-muted-foreground">
      {children}
    </blockquote>
  ),
  code: ({ children, className }) => (
    <code
      className={`rounded bg-muted/70 px-1 py-0.5 font-mono text-[12px] text-foreground/90 ${className ?? ''}`}
    >
      {children}
    </code>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full border-collapse text-[12px]">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-border/60 bg-muted/40 px-2 py-1 text-left font-semibold">
      {children}
    </th>
  ),
  td: ({ children }) => <td className="border border-border/50 px-2 py-1 align-top">{children}</td>,
}

export function AiContextModal({
  open,
  clientId,
  businessName,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  clientId: string | null
  businessName: string
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
}) {
  const [value, setValue] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [mode, setMode] = useState<'preview' | 'edit'>('preview')

  useEffect(() => {
    if (!open || !clientId) return
    let active = true
    const load = async () => {
      setLoading(true)
      try {
        const r = await getClientAiContext(clientId)
        if (active) {
          const text = r.aiContext ?? ''
          setValue(text)
          // Open to Preview when there's something to read, Edit when empty.
          setMode(text.trim() ? 'preview' : 'edit')
        }
      } catch {
        if (active) setValue('')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [open, clientId])

  const save = async () => {
    if (!clientId) return
    setSaving(true)
    const res = await updateClientAiContext(clientId, value)
    setSaving(false)
    if ('error' in res) {
      toast.error(res.error)
      return
    }
    toast.success('AI context saved')
    onSaved?.()
    onOpenChange(false)
  }

  const hasContent = value.trim().length > 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] flex-col sm:max-w-[820px]">
        <DialogHeader>
          <div className="flex items-start justify-between gap-4 pr-8">
            <div className="min-w-0">
              <DialogTitle className="truncate">AI Context — {businessName}</DialogTitle>
              <DialogDescription>
                Brand voice, tone, and rules. Injected into every Claude Code skill run for this
                client.
              </DialogDescription>
            </div>
            {/* Preview / Edit toggle */}
            <div className="mt-0.5 inline-flex shrink-0 rounded-lg bg-muted/40 p-1 ring-1 ring-inset ring-border/50">
              {(['preview', 'edit'] as const).map((m) => {
                const active = mode === m
                const Icon = m === 'preview' ? Eye : Pencil
                return (
                  <button
                    key={m}
                    onClick={() => setMode(m)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-all ${
                      active
                        ? 'bg-card text-foreground shadow-sm ring-1 ring-inset ring-border/60'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {m}
                  </button>
                )
              })}
            </div>
          </div>
        </DialogHeader>

        {mode === 'preview' ? (
          <div className="h-[54vh] min-h-[220px] max-h-[76vh] resize-y overflow-auto rounded-md border border-border/60 bg-background/40 p-4">
            {loading ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : hasContent ? (
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={MD_COMPONENTS}>
                {value}
              </ReactMarkdown>
            ) : (
              <div className="flex h-full flex-col items-center justify-center py-12 text-center">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-muted/50 ring-1 ring-inset ring-border/60">
                  <FileText className="h-5 w-5 text-muted-foreground" />
                </div>
                <p className="text-sm font-medium">No AI context yet</p>
                <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                  Add brand voice, key facts, and rules so runs sound like this client.
                </p>
                <Button size="sm" className="mt-3" onClick={() => setMode('edit')}>
                  <Pencil className="h-3.5 w-3.5" /> Add context
                </Button>
              </div>
            )}
          </div>
        ) : (
          <textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            disabled={loading}
            placeholder={'# Brand voice\n- Warm, local, no jargon\n\n## Key facts\n- ...'}
            className="h-[54vh] min-h-[220px] max-h-[76vh] resize-y rounded-md border border-border/60 bg-background p-4 font-mono text-[13px] leading-relaxed"
          />
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || loading}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
