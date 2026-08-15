'use client'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Sparkles, FileText, Lock } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { getClientBrain, updateClientBrain } from '@/actions/clients'
import {
  BRAIN_SECTIONS,
  computeCompleteness,
  emptyBrain,
  type ClientBrain,
} from '@/lib/clients/brain'

export function ClientBrainSheet({
  open,
  clientId,
  businessName,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  clientId: string | null
  businessName: string
  onOpenChange: (o: boolean) => void
  onSaved?: () => void
}) {
  const [brain, setBrain] = useState<ClientBrain>(emptyBrain())
  const [advanced, setAdvanced] = useState({ ragDocs: 0, profile: 'Core (default)' })
  const [paste, setPaste] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open || !clientId) return
    let active = true
    setLoading(true)
    getClientBrain(clientId)
      .then((r) => {
        if (active) {
          setBrain(r.brain)
          setAdvanced(r.advancedSummary)
        }
      })
      .catch(() => {
        if (active) setBrain(emptyBrain())
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, clientId])

  const completeness = useMemo(() => computeCompleteness(brain), [brain])

  const setSection = (group: 'core' | 'extended', key: string, value: string) =>
    setBrain((b) => ({ ...b, [group]: { ...b[group], [key]: value } }))

  const save = async () => {
    if (!clientId) return
    setSaving(true)
    const res = await updateClientBrain(clientId, brain)
    setSaving(false)
    if ('error' in res) {
      toast.error(res.error)
      return
    }
    toast.success('Brain saved')
    onSaved?.()
    onOpenChange(false)
  }

  const legacy = (brain.legacy ?? '').trim()

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
        <SheetHeader className="border-b border-border/60 p-5">
          <SheetTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" /> Brain — {businessName}
          </SheetTitle>
          <SheetDescription>
            The client&apos;s AI context. Used by every automation and skill run for this client.
          </SheetDescription>
          <div className="mt-2">
            <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Completeness</span>
              <span className="tabular-nums">
                {completeness.filled}/{completeness.total} sections
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${completeness.pct}%` }}
              />
            </div>
          </div>
        </SheetHeader>

        <div className="flex-1 space-y-6 overflow-auto p-5">
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <>
              {(['core', 'extended'] as const).map((group) => (
                <section key={group} className="space-y-4">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {group === 'core' ? 'Core' : 'Extended'}
                  </h3>
                  {BRAIN_SECTIONS.filter((s) => s.group === group).map((s) => (
                    <div key={s.key} className="space-y-1.5">
                      <label className="text-[13px] font-medium text-foreground">{s.label}</label>
                      <p className="text-[11px] text-muted-foreground">{s.prompt}</p>
                      <textarea
                        value={(brain[group] as Record<string, string | undefined>)[s.key] ?? ''}
                        onChange={(e) => setSection(group, s.key, e.target.value)}
                        className="min-h-[72px] w-full resize-y rounded-md border border-border/60 bg-background p-2.5 text-[13px] leading-relaxed"
                      />
                    </div>
                  ))}
                </section>
              ))}

              {legacy && (
                <section className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[12px] font-semibold text-amber-600 dark:text-amber-400">
                      Imported context
                    </h3>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setBrain((b) => ({ ...b, legacy: '' }))}
                    >
                      Clear imported
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Move this into the sections above, then clear it.
                  </p>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background/60 p-2 text-[12px]">
                    {legacy}
                  </pre>
                </section>
              )}

              <section className="space-y-1.5">
                <label className="text-[13px] font-medium text-foreground">
                  Paste existing context
                </label>
                <p className="text-[11px] text-muted-foreground">
                  Paste anything you already have; it&apos;s imported below for you to sort into
                  sections.
                </p>
                <textarea
                  value={paste}
                  onChange={(e) => setPaste(e.target.value)}
                  className="min-h-[60px] w-full resize-y rounded-md border border-border/60 bg-background p-2.5 text-[13px]"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!paste.trim()}
                  onClick={() => {
                    setBrain((b) => ({
                      ...b,
                      legacy: [(b.legacy ?? '').trim(), paste.trim()].filter(Boolean).join('\n\n'),
                    }))
                    setPaste('')
                  }}
                >
                  Import
                </Button>
              </section>

              <section className="rounded-lg border border-border/60 bg-muted/30 p-3">
                <div className="flex items-center gap-2 text-[12px] font-medium">
                  <FileText className="h-3.5 w-3.5 text-muted-foreground" /> Advanced data
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {advanced.ragDocs === 0
                    ? 'No reference documents'
                    : `${advanced.ragDocs} reference documents`}{' '}
                  · Context profile: {advanced.profile}
                </p>
                <span
                  className="mt-2 inline-flex cursor-not-allowed items-center gap-1 text-[11px] text-muted-foreground/70"
                  title="Available soon"
                >
                  <Lock className="h-3 w-3" /> Set up advanced data →
                </span>
              </section>
            </>
          )}
        </div>

        <SheetFooter className="flex-row justify-end border-t border-border/60 p-4">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || loading}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
