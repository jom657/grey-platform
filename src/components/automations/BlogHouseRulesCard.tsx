'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { formatDistanceToNow, format } from 'date-fns'
import { toast } from 'sonner'
import { BookCheck, Sparkles, Loader2, History, RotateCcw, ChevronRight, X, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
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
import { getBlogRules, saveBlogRules, improveBlogRules, restoreBlogRules } from '@/actions/blog-rules'
import { lineDiff } from '@/lib/blog/line-diff'
import type { RuleVersion } from '@/lib/blog/rules'

const MAX = 8000
const SOURCE_LABEL: Record<RuleVersion['source'], string> = {
  UI: 'Edited',
  AI: 'Improved with AI',
  MCP: 'From Claude (Discord)',
  RESTORE: 'Restored',
}
const PLACEHOLDER = `No house rules yet. Write them here, or describe what you want below and let AI write them. For example:

## Topics
- Only topics the client actually offers; skip anything outside their service area.

## Quality
- Every cost post gives a local price range, labeled as a typical range.
- Mention one local detail (climate, permits, housing age) in each post.`

/**
 * Blog & Social → Settings: the team lead's own rules for the writer, on top of
 * the code-owned process. Edit directly, or describe an idea and let Claude
 * (sidecar) merge it in; review the before/after, edit, then Save. Every save is
 * a version that can be restored.
 */
export function BlogHouseRulesCard() {
  const [loaded, setLoaded] = useState(false)
  const [saved, setSaved] = useState('')
  const [text, setText] = useState('')
  const [versions, setVersions] = useState<RuleVersion[]>([])
  const [canEdit, setCanEdit] = useState(false)
  const [note, setNote] = useState('')
  const [fromAi, setFromAi] = useState(false)
  const [idea, setIdea] = useState('')
  const [draft, setDraft] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [viewId, setViewId] = useState<string | null>(null)
  const [restoreId, setRestoreId] = useState<string | null>(null)
  const [saving, startSave] = useTransition()
  const [improving, startImprove] = useTransition()
  const [restoring, startRestore] = useTransition()

  const load = () =>
    getBlogRules()
      .then((r) => {
        setSaved(r.rules)
        setText(r.rules)
        setVersions(r.versions)
        setCanEdit(r.canEdit)
        setLoaded(true)
      })
      .catch((e: unknown) => toast.error(e instanceof Error ? e.message : String(e)))

  useEffect(() => {
    void load()
  }, [])

  const dirty = text.trim() !== saved.trim()
  const diff = useMemo(() => (draft !== null ? lineDiff(text.trim(), draft) : []), [draft, text])

  const save = () =>
    startSave(async () => {
      const res = await saveBlogRules(text, note, fromAi)
      if (!res.ok) return void toast.error(res.error)
      toast.success(res.changed ? 'House rules saved. The next run uses them.' : 'No changes to save')
      setNote('')
      setFromAi(false)
      await load()
    })

  const improve = () =>
    startImprove(async () => {
      const res = await improveBlogRules(text, idea)
      if (!res.ok) return void toast.error(res.error)
      setDraft(res.draft)
    })

  const useDraft = () => {
    if (draft === null) return
    setText(draft)
    setFromAi(true)
    if (!note.trim()) setNote(idea.trim().slice(0, 140))
    setDraft(null)
    setIdea('')
    toast.message('Draft added to the editor. Review it, then Save.')
  }

  const restore = () =>
    startRestore(async () => {
      if (!restoreId) return
      const res = await restoreBlogRules(restoreId)
      setRestoreId(null)
      if (!res.ok) return void toast.error(res.error)
      toast.success(res.changed ? 'Version restored' : 'That version is already the current rules')
      setFromAi(false)
      setNote('')
      await load()
    })

  return (
    <section className="rounded-2xl border border-border/60 bg-card p-5 shadow-xs">
      <div className="mb-4 flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/12 ring-1 ring-inset ring-emerald-500/20">
          <BookCheck className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold tracking-tight">House rules</h3>
          <p className="text-[12px] text-muted-foreground">
            Your own rules for picking topics and writing posts, for every client. They win over the default writing
            guidance in the process below. The next run uses whatever is saved here.
          </p>
        </div>
        {versions[0] && (
          <p className="hidden shrink-0 text-right text-[11px] text-muted-foreground sm:block">
            Last saved {formatDistanceToNow(new Date(versions[0].createdAt), { addSuffix: true })}
            {versions[0].createdByName ? ` by ${versions[0].createdByName}` : ''}
          </p>
        )}
      </div>

      {!loaded ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className="space-y-4">
          {/* Editor */}
          <div className="space-y-2">
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              readOnly={!canEdit}
              rows={12}
              placeholder={PLACEHOLDER}
              className="text-[13px] leading-relaxed"
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-[11px] tabular-nums ${text.length > MAX ? 'text-destructive' : 'text-muted-foreground'}`}>
                {text.length.toLocaleString()} / {MAX.toLocaleString()}
              </span>
              {dirty && (
                <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300">
                  Unsaved changes
                </span>
              )}
              {canEdit && (
                <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
                  <Input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="What changed (optional)"
                    className="h-8 text-xs sm:w-64"
                  />
                  {dirty && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setText(saved)
                        setFromAi(false)
                      }}
                    >
                      Undo
                    </Button>
                  )}
                  <Button size="sm" onClick={save} disabled={saving || !dirty || text.length > MAX}>
                    {saving ? 'Saving…' : 'Save rules'}
                  </Button>
                </div>
              )}
            </div>
            {!canEdit && (
              <p className="text-[11px] text-muted-foreground">Only admins and managers can change the house rules.</p>
            )}
          </div>

          {/* Improve with AI */}
          {canEdit && (
            <div className="rounded-xl border border-primary/25 bg-primary/[0.04] p-3.5">
              <div className="mb-2 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                <p className="text-[12.5px] font-semibold">Improve with AI</p>
                <p className="text-[11.5px] text-muted-foreground">
                  · describe what you want in plain words; Claude turns it into rules
                </p>
              </div>
              {draft === null ? (
                <div className="space-y-2">
                  <Textarea
                    value={idea}
                    onChange={(e) => setIdea(e.target.value)}
                    rows={3}
                    disabled={improving}
                    placeholder="e.g. Posts feel generic. I want local details like neighborhoods, weather and permits, and a price range in every cost topic. Skip topics the client doesn't offer."
                    className="text-[13px]"
                  />
                  <div className="flex items-center justify-end gap-2">
                    {improving && (
                      <span className="text-[11.5px] text-muted-foreground">Claude is writing the rules, about a minute…</span>
                    )}
                    <Button size="sm" variant="secondary" onClick={improve} disabled={improving || !idea.trim()} className="gap-1.5">
                      {improving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      {improving ? 'Improving…' : 'Improve with AI'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-[11.5px] text-muted-foreground">
                    Suggested changes to the rules in the editor.{' '}
                    <span className="text-emerald-700 dark:text-emerald-300">Green</span> is added,{' '}
                    <span className="text-rose-700 dark:text-rose-300">red</span> is removed. Nothing is saved yet.
                  </p>
                  <div className="max-h-80 overflow-auto rounded-lg border border-border/60 bg-background/60 py-1.5 font-mono text-[12px] leading-relaxed">
                    {diff.map((l, i) => (
                      <div
                        key={i}
                        className={`whitespace-pre-wrap px-3 ${
                          l.kind === 'add'
                            ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                            : l.kind === 'del'
                              ? 'bg-rose-500/10 text-rose-800 line-through decoration-rose-500/40 dark:text-rose-200'
                              : 'text-muted-foreground'
                        }`}
                      >
                        <span className="mr-2 select-none opacity-60">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
                        {l.text || ' '}
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setDraft(null)} className="gap-1.5">
                      <X className="h-3.5 w-3.5" /> Discard
                    </Button>
                    <Button size="sm" onClick={useDraft} className="gap-1.5">
                      <Check className="h-3.5 w-3.5" /> Use this draft
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* History */}
          <div className="border-t border-border/40 pt-3">
            <button
              type="button"
              onClick={() => setShowHistory((s) => !s)}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground hover:text-foreground"
            >
              <ChevronRight className={`h-3.5 w-3.5 transition-transform ${showHistory ? 'rotate-90' : ''}`} />
              <History className="h-3.5 w-3.5" />
              Version history ({versions.length})
            </button>
            {showHistory && (
              <div className="mt-2.5 space-y-1.5">
                {versions.length === 0 && (
                  <p className="text-[12px] text-muted-foreground">No versions yet. Each save adds one here.</p>
                )}
                {versions.map((v, i) => (
                  <div key={v.id} className="rounded-lg border border-border/50">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-[12px]">
                      <span className="font-medium tabular-nums">{format(new Date(v.createdAt), 'MMM d, yyyy h:mm a')}</span>
                      <span className="text-muted-foreground">{v.createdByName ?? 'Unknown'}</span>
                      <span className="rounded-md bg-muted/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground ring-1 ring-inset ring-border/60">
                        {SOURCE_LABEL[v.source]}
                      </span>
                      {i === 0 && (
                        <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-300">
                          Current
                        </span>
                      )}
                      {v.note && <span className="min-w-0 truncate text-muted-foreground">· {v.note}</span>}
                      <div className="ml-auto flex items-center gap-1">
                        <Button size="sm" variant="ghost" className="h-7 text-[11.5px]" onClick={() => setViewId(viewId === v.id ? null : v.id)}>
                          {viewId === v.id ? 'Hide' : 'View'}
                        </Button>
                        {canEdit && i > 0 && (
                          <Button size="sm" variant="ghost" className="h-7 gap-1 text-[11.5px]" onClick={() => setRestoreId(v.id)}>
                            <RotateCcw className="h-3 w-3" /> Restore
                          </Button>
                        )}
                      </div>
                    </div>
                    {viewId === v.id && (
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap border-t border-border/50 bg-muted/20 px-3 py-2 font-sans text-[12px] leading-relaxed text-muted-foreground">
                        {v.body || '(empty: no rules)'}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <AlertDialog open={restoreId !== null} onOpenChange={(o) => !o && setRestoreId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore this version?</AlertDialogTitle>
            <AlertDialogDescription>
              It becomes the current house rules and the next run uses it. The rules you have now stay in the history,
              so you can switch back.{dirty ? ' Your unsaved edits in the editor will be lost.' : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={restore} disabled={restoring}>
              Restore version
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
