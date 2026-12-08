'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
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
import { getClientBrain, updateClientBrain, organizeBrainFromText, draftClientBrainFromWebsite } from '@/actions/clients'
import { getPortalClientBrain, updatePortalClientBrain, draftPortalClientBrainFromWebsite } from '@/actions/portal-brain'
import {
  BRAIN_SECTIONS,
  computeCompleteness,
  emptyBrain,
  parseListLines,
  parsePairLines,
  parseServiceLines,
  type ClientBrain,
} from '@/lib/clients/brain'
import { mergeDraft, checkPairListLines, type BrainDraft } from '@/lib/clients/brain-draft'

type Mode = 'autofill' | 'sections'
type Group = 'core' | 'extended' | 'marketing'

const GROUP_LABELS: Record<Group, string> = { core: 'Core', extended: 'Extended', marketing: 'Marketing' }

// Fixed format and zone, so server and browser render the same text.
const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : DATE_FORMAT.format(d)
}

type Meta = NonNullable<ClientBrain['sectionMeta']>[string]

function MetaLine({ meta }: { meta: Meta | undefined }) {
  if (!meta) return null
  const date = formatDate(meta.at)
  return (
    <p className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
      {!meta.needsReview && (
        <span>
          Updated by {meta.by}
          {date ? ` on ${date}` : ''}
        </span>
      )}
      {meta.needsReview && (
        <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
          Check this — drafted from website
        </span>
      )}
    </p>
  )
}

const pairText = (rows: { a?: string; b?: string }[] | undefined) =>
  (rows ?? []).map((r) => (r.b ? `${r.a ?? ''} | ${r.b}` : (r.a ?? ''))).join('\n')

/** The four list editors, as text (one entry per line). */
type ListTexts = { areas: string; keywords: string; pages: string; competitors: string }

function listTextsOf(b: ClientBrain): ListTexts {
  return {
    areas: (b.serviceAreas ?? []).join('\n'),
    keywords: pairText((b.targetKeywords ?? []).map((e) => ({ a: e.keyword, b: e.url }))),
    pages: pairText((b.priorityPages ?? []).map((e) => ({ a: e.url, b: e.purpose }))),
    competitors: pairText((b.competitorList ?? []).map((e) => ({ a: e.name, b: e.website }))),
  }
}

export function ClientBrainSheet({
  host = 'team',
  open,
  clientId,
  businessName,
  onOpenChange,
  onSaved,
}: {
  host?: 'team' | 'portal'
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
  // Fill from website: runs once per click; "Replace filled sections too" overwrites instead of only filling empty ones.
  const [filling, setFilling] = useState(false)
  const [fillReplace, setFillReplace] = useState(false)
  // The saved history as loaded. The local "Check this" marks are never sent: Save sends this back and the server stamps what changed.
  const [loadedMeta, setLoadedMeta] = useState<ClientBrain['sectionMeta']>(undefined)
  const [confirmOpen, setConfirmOpen] = useState(false)
  // "Services we perform" is a list; edited as one service per line.
  const [serviceText, setServiceText] = useState('')
  // The four structured lists, edited as one entry per line and parsed on save.
  const [listText, setListText] = useState<ListTexts>({ areas: '', keywords: '', pages: '', competitors: '' })
  // What the lists read as when loaded: only a list the user edited is rewritten on save.
  const [initialLists, setInitialLists] = useState<ListTexts>({ areas: '', keywords: '', pages: '', competitors: '' })
  // The version of the Brain this sheet loaded; sent back so a stale save is refused.
  const [loadedAt, setLoadedAt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  // A failed load leaves an empty editor: Save stays off so it can't replace the stored Brain.
  const [loadFailed, setLoadFailed] = useState(false)
  const portal = host === 'portal'
  // The run in flight (one object per click). Any load, close or client change drops it, so a late result is discarded.
  const fillRun = useRef<object | null>(null)
  // The editor as it is now: a draft merges into this, not into what the button click saw.
  const live = useRef({ brain, listText, serviceText })
  useEffect(() => {
    live.current = { brain, listText, serviceText }
  })

  useEffect(() => {
    fillRun.current = null
    if (!open || !clientId) return
    let active = true
    // Nothing from the previous client may show while this one loads.
    /* eslint-disable react-hooks/set-state-in-effect */
    setLoading(true)
    setError(null)
    setBrain(emptyBrain())
    setServiceText('')
    setListText({ areas: '', keywords: '', pages: '', competitors: '' })
    setLoadedAt(null)
    setLoadedMeta(undefined)
    setFilling(false)
    setInitialLists({ areas: '', keywords: '', pages: '', competitors: '' })
    setLoadFailed(false)
    /* eslint-enable react-hooks/set-state-in-effect */
    const load = portal
      ? getPortalClientBrain(clientId).then((r) => ({ brain: r.brain, advancedSummary: null }))
      : getClientBrain(clientId)
    load
      .then((r) => {
        if (!active) return
        setBrain(r.brain)
        setLoadedAt(r.brain.updatedAt ?? null)
        setLoadedMeta(r.brain.sectionMeta)
        setServiceText((r.brain.serviceList ?? []).join('\n'))
        const texts = listTextsOf(r.brain)
        setListText(texts)
        setInitialLists(texts)
        if (r.advancedSummary) setAdvanced(r.advancedSummary)
        // Land on Sections when there's already structured content; otherwise
        // start naive users on the paste-and-distribute flow (team only).
        setMode(portal || computeCompleteness(r.brain).filled > 0 ? 'sections' : 'autofill')
      })
      .catch(() => {
        if (!active) return
        setBrain(emptyBrain())
        setLoadFailed(true)
        setError("Couldn't load this Brain. Close and try again.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, clientId, portal, reloadTick])

  const completeness = useMemo(() => computeCompleteness(brain), [brain])

  const setSection = (group: Group, key: string, value: string) =>
    setBrain((b) => ({ ...b, [group]: { ...(b[group] ?? {}), [key]: value } }))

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

  const runFill = async () => {
    if (!clientId || loadFailed || filling) return
    const run = {}
    fillRun.current = run
    setFilling(true)
    setError(null)
    let res: { draft: BrainDraft } | { error: string }
    try {
      res = portal ? await draftPortalClientBrainFromWebsite(clientId) : await draftClientBrainFromWebsite(clientId)
    } catch (e) {
      res = { error: e instanceof Error && e.message ? e.message : "Couldn't draft from the website. Fill it in by hand." }
    }
    // The sheet was closed or moved to another client meanwhile: drop the result.
    if (fillRun.current !== run) return
    fillRun.current = null
    setFilling(false)
    if ('error' in res) {
      setError(res.error)
      toast.error(res.error)
      return
    }
    const { brain, listText, serviceText } = live.current
    const emptyOnly = !fillReplace
    const before = brain
    // Sections merge into the Brain; the lists live in the text boxes, so merge those the same way.
    const { serviceAreas, targetKeywords, priorityPages, competitorList, serviceList, ...sectionsOnly } = res.draft
    const merged = mergeDraft(before, sectionsOnly, { emptyOnly })
    const draftTexts = listTextsOf({ ...emptyBrain(), serviceAreas, targetKeywords, priorityPages, competitorList })
    const touched: string[] = []
    for (const sec of BRAIN_SECTIONS) {
      const get = (b: ClientBrain) => ((b[sec.group] as Record<string, string | undefined> | undefined)?.[sec.key] ?? '').trim()
      if (get(merged) !== get(before)) touched.push(sec.key)
    }
    const nextLists = { ...listText }
    const listFields = [
      ['serviceAreas', 'areas', serviceAreas?.length],
      ['targetKeywords', 'keywords', targetKeywords?.length],
      ['priorityPages', 'pages', priorityPages?.length],
      ['competitorList', 'competitors', competitorList?.length],
    ] as const
    for (const [key, field, n] of listFields) {
      if (!n || (emptyOnly && listText[field].trim()) || draftTexts[field] === listText[field]) continue
      nextLists[field] = draftTexts[field]
      touched.push(key)
    }
    if (serviceList?.length && !(emptyOnly && serviceText.trim())) setServiceText(serviceList.join('\n'))
    setListText(nextLists)
    const now = new Date().toISOString()
    const marks = Object.fromEntries(
      touched.map((k) => [k, { at: now, by: 'Website draft', source: 'website' as const, needsReview: true }])
    )
    setBrain({ ...merged, sectionMeta: { ...(merged.sectionMeta ?? {}), ...marks } })
    setMode('sections')
    toast.success(touched.length ? 'Drafted from the website. Check it, then save.' : 'Nothing new to fill in.')
  }

  const save = async () => {
    if (!clientId || loadFailed || filling) return
    const lineProblem =
      (listText.keywords !== initialLists.keywords && checkPairListLines('keywords', listText.keywords)) ||
      (listText.pages !== initialLists.pages && checkPairListLines('pages', listText.pages)) ||
      (listText.competitors !== initialLists.competitors && checkPairListLines('competitors', listText.competitors))
    if (lineProblem) {
      setError(lineProblem)
      toast.error(lineProblem)
      return
    }
    setSaving(true)
    setError(null)
    const next: ClientBrain = { ...brain }
    // Drop the local "Check this" marks: unchanged keys keep their stored history, changed keys get stamped fresh.
    if (loadedMeta) next.sectionMeta = loadedMeta
    else delete next.sectionMeta
    const list = parseServiceLines(serviceText)
    if (list.join('\n') !== (brain.serviceList ?? []).join('\n')) {
      next.serviceList = list.length ? list : undefined
      next.serviceListSource = list.length ? 'manual' : undefined
    }
    if (listText.areas !== initialLists.areas) {
      const v = parseListLines(listText.areas, 50)
      next.serviceAreas = v.length ? v : undefined
    }
    if (listText.keywords !== initialLists.keywords) {
      const v = parsePairLines(listText.keywords, 50).map((e) => (e.b ? { keyword: e.a, url: e.b } : { keyword: e.a }))
      next.targetKeywords = v.length ? v : undefined
    }
    if (listText.pages !== initialLists.pages) {
      const v = parsePairLines(listText.pages, 30).map((e) => (e.b ? { url: e.a, purpose: e.b } : { url: e.a }))
      next.priorityPages = v.length ? v : undefined
    }
    if (listText.competitors !== initialLists.competitors) {
      const v = parsePairLines(listText.competitors, 20).map((e) => (e.b ? { name: e.a, website: e.b } : { name: e.a }))
      next.competitorList = v.length ? v : undefined
    }
    let res: { ok: true } | { error: string }
    try {
      res = portal
        ? await updatePortalClientBrain(clientId, next, loadedAt)
        : await updateClientBrain(clientId, next, loadedAt ?? '')
    } catch (e) {
      // A conflict from the team action is thrown or returned; show either, keep the sheet open.
      res = { error: e instanceof Error && e.message ? e.message : 'Could not save the Brain.' }
    }
    setSaving(false)
    if ('error' in res) {
      setError(res.error)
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

          {!loading && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button size="sm" variant="secondary" onClick={() => void runFill()} disabled={filling || loading || loadFailed || saving}>
                {filling ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading the website…
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3.5 w-3.5" /> Fill from website
                  </>
                )}
              </Button>
              <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <Checkbox checked={fillReplace} onCheckedChange={(c) => setFillReplace(c === true)} disabled={filling} />
                Replace filled sections too
              </label>
            </div>
          )}

          {/* Mode toggle (team only: auto-fill works from the imported text) */}
          {!portal && (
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
          )}
        </SheetHeader>

        <div className="flex-1 overflow-auto p-5">
          {error && (
            <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-[12px] text-foreground">
              <span>{error}</span>
              <Button size="sm" variant="secondary" onClick={() => setReloadTick((n) => n + 1)}>
                Reload
              </Button>
            </div>
          )}
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : !portal && mode === 'autofill' ? (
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
              {(['core', 'extended', 'marketing'] as const).map((group) => (
                <section key={group} className="space-y-4">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {GROUP_LABELS[group]}
                  </h3>
                  {BRAIN_SECTIONS.filter((s) => s.group === group).map((s) => (
                    <div key={s.key} className="space-y-1.5">
                      <label className="text-[13px] font-medium text-foreground">{s.label}</label>
                      <p className="text-[11px] text-muted-foreground">{s.prompt}</p>
                      <textarea
                        value={(brain[group] as Record<string, string | undefined> | undefined)?.[s.key] ?? ''}
                        onChange={(e) => setSection(group, s.key, e.target.value)}
                        className="min-h-[72px] w-full resize-y rounded-md border border-border/60 bg-background p-2.5 text-[13px] leading-relaxed"
                      />
                      <MetaLine meta={brain.sectionMeta?.[s.key]} />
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

              {/* Structured lists, one entry per line */}
              <section className="space-y-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Lists</h3>
                {(
                  [
                    ['serviceAreas', 'areas', 'Service areas', 'One town or area per line (up to 50).', 'Austin\nRound Rock\nCedar Park', 'min-h-[90px]'],
                    ['targetKeywords', 'keywords', 'Target keywords', 'One per line: keyword | page URL (the page is optional).', 'drain cleaning | https://example.com/drains', 'min-h-[110px]'],
                    ['priorityPages', 'pages', 'Priority pages', 'One per line: URL | purpose (the purpose is optional).', 'https://example.com/water-heaters | Top lead page', 'min-h-[90px]'],
                    ['competitorList', 'competitors', 'Competitors', 'One per line: name | website (the website is optional).', 'Acme Plumbing | https://acme.example', 'min-h-[90px]'],
                  ] as const
                ).map(([key, field, label, hint, placeholder, height]) => (
                  <div key={key} className="space-y-1.5">
                    <label className="text-[13px] font-medium text-foreground">{label}</label>
                    <p className="text-[11px] text-muted-foreground">{hint}</p>
                    <textarea
                      value={listText[field]}
                      onChange={(e) => setListText((t) => ({ ...t, [field]: e.target.value }))}
                      placeholder={placeholder}
                      className={`${height} w-full resize-y rounded-md border border-border/60 bg-background p-2.5 text-[13px] leading-relaxed`}
                    />
                    <MetaLine meta={brain.sectionMeta?.[key]} />
                  </div>
                ))}
              </section>

              {/* Credentials — team only, excluded from AI by default */}
              {!portal && (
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
              )}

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

              {!portal && legacy && (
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

              {!portal && (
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
              )}
            </div>
          )}
        </div>

        <SheetFooter className="flex-row justify-end border-t border-border/60 p-4">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || loading || loadFailed || filling}>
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
