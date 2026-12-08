'use client'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Sparkles, FileText, Lock, Wand2, Loader2, Plus, Trash2 } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { getClientBrain, updateClientBrain, organizeBrainFromText } from '@/actions/clients'
import {
  BRAIN_SECTIONS,
  computeCompleteness,
  emptyBrain,
  parseServiceLines,
  type ClientBrain,
} from '@/lib/clients/brain'

type Mode = 'autofill' | 'sections'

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
  const [mode, setMode] = useState<Mode>('autofill')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [distributing, setDistributing] = useState(false)
  const [fillEmptyOnly, setFillEmptyOnly] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  // "Services we perform" is a list; edited as one service per line.
  const [serviceText, setServiceText] = useState('')

  useEffect(() => {
    if (!open || !clientId) return
    let active = true
    setLoading(true)
    getClientBrain(clientId)
      .then((r) => {
        if (!active) return
        setBrain(r.brain)
        setServiceText((r.brain.serviceList ?? []).join('\n'))
        setAdvanced(r.advancedSummary)
        // Land on Sections when there's already structured content; otherwise
        // start naive users on the paste-and-distribute flow.
        setMode(computeCompleteness(r.brain).filled > 0 ? 'sections' : 'autofill')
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

  const setLegacy = (value: string) => setBrain((b) => ({ ...b, legacy: value }))
  const setCredentials = (value: string) => setBrain((b) => ({ ...b, credentials: value }))

  const addCustom = () =>
    setBrain((b) => ({ ...b, custom: [...(b.custom ?? []), { label: '', content: '' }] }))
  const updateCustom = (i: number, field: 'label' | 'content', value: string) =>
    setBrain((b) => {
      const custom = [...(b.custom ?? [])]
      custom[i] = { ...custom[i], [field]: value }
      return { ...b, custom }
    })
  const removeCustom = (i: number) =>
    setBrain((b) => ({ ...b, custom: (b.custom ?? []).filter((_, idx) => idx !== i) }))

  const runDistribute = async (emptyOnly: boolean) => {
    const text = (brain.legacy ?? '').trim()
    if (!text) {
      toast.error('Paste some context first.')
      return
    }
    setDistributing(true)
    const res = await organizeBrainFromText(text)
    setDistributing(false)
    if ('error' in res) {
      toast.error(res.error)
      return
    }
    setBrain((cur) => {
      const merged: ClientBrain = { ...cur, core: { ...cur.core }, extended: { ...cur.extended }, marketing: { ...cur.marketing } }
      for (const s of BRAIN_SECTIONS) {
        const v = (res.brain[s.group] as Record<string, string | undefined> | undefined)?.[s.key]
        if (!v || !v.trim()) continue
        const current = ((merged[s.group] as Record<string, string | undefined>)[s.key] ?? '').trim()
        // In "fill empty only" mode, never touch a section that already has content.
        if (emptyOnly && current) continue
        ;(merged[s.group] as Record<string, string>)[s.key] = v.trim()
      }
      // Leftover: replace on a full overwrite; in empty-only mode only set it
      // when there's nothing there yet, so we stay non-destructive.
      if (!emptyOnly) merged.legacy = res.unsorted
      else if (!(merged.legacy ?? '').trim()) merged.legacy = res.unsorted
      return merged
    })
    setMode('sections')
    toast.success(
      res.unsorted
        ? 'Sorted — check leftover in “Imported context”, then save'
        : 'Sorted into sections — review and save'
    )
  }

  const handleDistributeClick = () => {
    if (!(brain.legacy ?? '').trim()) {
      toast.error('Paste some context first.')
      return
    }
    // A full (overwriting) re-distribute over existing content needs a confirm.
    if (!fillEmptyOnly && completeness.filled > 0) {
      setConfirmOpen(true)
      return
    }
    void runDistribute(fillEmptyOnly)
  }

  const save = async () => {
    if (!clientId) return
    setSaving(true)
    const list = parseServiceLines(serviceText)
    const changed = list.join('\n') !== (brain.serviceList ?? []).join('\n')
    const next: ClientBrain = changed
      ? { ...brain, serviceList: list.length ? list : undefined, serviceListSource: list.length ? 'manual' : undefined }
      : brain
    const res = await updateClientBrain(clientId, next)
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

          {/* Mode toggle */}
          <div className="mt-3 inline-flex rounded-lg bg-muted/50 p-1 ring-1 ring-inset ring-border/50">
            {(
              [
                ['autofill', 'Auto-fill from text'],
                ['sections', 'Sections'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`rounded-md px-3 py-1 text-[11px] font-medium transition-all ${
                  mode === m
                    ? 'bg-card text-foreground shadow-sm ring-1 ring-inset ring-border/60'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-auto p-5">
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : mode === 'autofill' ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-primary/25 bg-primary/5 p-3">
                <p className="text-[12px] font-medium text-foreground">
                  Paste everything you know about this client
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Notes, an old brief, their website copy — anything. Then let AI sort it into the
                  right sections. You just review and save.
                </p>
              </div>
              <textarea
                value={brain.legacy ?? ''}
                onChange={(e) => setLegacy(e.target.value)}
                placeholder="Paste the client's context here…"
                className="min-h-[280px] w-full resize-y rounded-md border border-border/60 bg-background p-3 text-[13px] leading-relaxed"
              />
              <p className="text-[11px] text-muted-foreground">
                This raw text is saved and used as-is even if you don&apos;t distribute it — so
                nothing is ever lost.
              </p>
              <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <Checkbox
                  checked={fillEmptyOnly}
                  onCheckedChange={(c) => setFillEmptyOnly(c === true)}
                />
                Only fill empty sections (don&apos;t overwrite what&apos;s already there)
              </label>
              <Button
                onClick={handleDistributeClick}
                disabled={distributing || !(brain.legacy ?? '').trim()}
                className="w-full"
              >
                {distributing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Distributing…
                  </>
                ) : (
                  <>
                    <Wand2 className="h-4 w-4" /> Distribute with AI
                  </>
                )}
              </Button>
            </div>
          ) : (
            <div className="space-y-6">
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

              {/* Services we perform — the list photo runs (and other tools) name work with */}
              <section className="space-y-1.5">
                <label className="text-[13px] font-medium text-foreground">Services we perform</label>
                <p className="text-[11px] text-muted-foreground">
                  The jobs this client does, one per line (e.g. Water Heater Replacement). Not the packages they buy from us.
                  {brain.serviceListSource && brain.serviceListSource !== 'manual' && (
                    <> Filled {brain.serviceListSource === 'onboarding' ? 'from the onboarding form' : brain.serviceListSource === 'website' ? "from the client's website" : 'by AI'}.</>
                  )}
                </p>
                <textarea
                  value={serviceText}
                  onChange={(e) => setServiceText(e.target.value)}
                  placeholder={'Whole House Water Filter Installation\nWater Heater Replacement\nDrain Cleaning'}
                  className="min-h-[110px] w-full resize-y rounded-md border border-border/60 bg-background p-2.5 text-[13px] leading-relaxed"
                />
              </section>

              {/* Credentials — dedicated sensitive field, excluded from AI by default */}
              <section className="space-y-2 rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
                <div className="flex items-center gap-2">
                  <Lock className="h-3.5 w-3.5 text-rose-500" />
                  <h3 className="text-[12px] font-semibold text-rose-600 dark:text-rose-400">
                    Credentials (sensitive)
                  </h3>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  SSH, logins, API keys. Stored so the agent can use them — but{' '}
                  <span className="font-medium text-foreground">excluded from AI runs by default</span>.
                  Only sent when an automation explicitly opts in (with a risk confirmation).
                </p>
                <textarea
                  value={brain.credentials ?? ''}
                  onChange={(e) => setCredentials(e.target.value)}
                  placeholder="e.g. WP admin: user / pass · SSH: root@host · GA4: 12345"
                  className="min-h-[80px] w-full resize-y rounded-md border border-rose-500/30 bg-background p-2.5 text-[13px] leading-relaxed"
                />
              </section>

              {/* Custom, freely-named sections */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Custom sections
                  </h3>
                  <Button size="sm" variant="secondary" onClick={addCustom}>
                    <Plus className="h-3.5 w-3.5" /> Add section
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Extra context under your own headings (e.g. “Promo links”, “Compliance notes”).
                  Included in runs by default; automations can target them by name.
                </p>
                {(brain.custom ?? []).map((c, i) => (
                  <div key={i} className="space-y-1.5 rounded-lg border border-border/60 p-2.5">
                    <div className="flex items-center gap-2">
                      <input
                        value={c.label}
                        onChange={(e) => updateCustom(i, 'label', e.target.value)}
                        placeholder="Section name"
                        className="flex-1 rounded-md border border-border/60 bg-background px-2 py-1 text-[13px] font-medium"
                      />
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => removeCustom(i)}
                        aria-label="Remove section"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </div>
                    <textarea
                      value={c.content}
                      onChange={(e) => updateCustom(i, 'content', e.target.value)}
                      placeholder="What should the AI know for this section?"
                      className="min-h-[64px] w-full resize-y rounded-md border border-border/60 bg-background p-2.5 text-[13px] leading-relaxed"
                    />
                  </div>
                ))}
              </section>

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
                    Left over from auto-fill. Move anything useful into the sections above, then
                    clear it.
                  </p>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background/60 p-2 text-[12px]">
                    {legacy}
                  </pre>
                </section>
              )}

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
            </div>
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

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Overwrite filled sections?</AlertDialogTitle>
            <AlertDialogDescription>
              {completeness.filled} of {completeness.total} sections already have content.
              Distributing will replace them with the AI&apos;s new result. Nothing is saved until
              you click Save — tick “Only fill empty sections” first to keep what you have.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void runDistribute(false)}>Overwrite</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  )
}
