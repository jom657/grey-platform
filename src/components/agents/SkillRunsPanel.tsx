'use client'

import { useEffect, useState, useTransition } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import { toast } from 'sonner'
import { formatDistanceToNow } from 'date-fns'
import {
  RefreshCw, History, CheckCircle2, AlertTriangle, Ban, Timer, Loader2,
  Inbox, Copy, Check, Sparkles, ChevronRight, FileText, Code2,
} from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { listOwnedSkillRuns, getSkillRun, type SkillRunSummary } from '@/actions/agents/skills'
import { formatCostCents } from '@/lib/agents/cost-calculator'

type RunStatus = SkillRunSummary['status']

const STATUS_META: Record<RunStatus, { chip: string; icon: React.ElementType; label: string; dot: string }> = {
  QUEUED:    { chip: 'bg-muted/60 text-muted-foreground ring-border/60',           icon: Timer,         label: 'Queued',    dot: 'bg-muted-foreground/60' },
  RUNNING:   { chip: 'bg-primary/12 text-primary ring-primary/25',                  icon: Loader2,       label: 'Running',   dot: 'bg-primary' },
  COMPLETED: { chip: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25',      icon: CheckCircle2,  label: 'Completed', dot: 'bg-emerald-500' },
  FAILED:    { chip: 'bg-rose-500/12 text-rose-500 ring-rose-500/25',               icon: AlertTriangle, label: 'Failed',    dot: 'bg-rose-500' },
  CANCELLED: { chip: 'bg-amber-500/12 text-amber-500 ring-amber-500/25',            icon: Ban,           label: 'Cancelled', dot: 'bg-amber-500' },
  TIMEOUT:   { chip: 'bg-amber-500/12 text-amber-500 ring-amber-500/25',            icon: Timer,         label: 'Timeout',   dot: 'bg-amber-500' },
}

type FilterKey = 'all' | 'completed' | 'failed' | 'active'
const FILTERS: { key: FilterKey; label: string; match: (s: RunStatus) => boolean }[] = [
  { key: 'all',       label: 'All',       match: () => true },
  { key: 'completed', label: 'Completed', match: (s) => s === 'COMPLETED' },
  { key: 'failed',    label: 'Failed',    match: (s) => s === 'FAILED' || s === 'CANCELLED' || s === 'TIMEOUT' },
  { key: 'active',    label: 'Active',    match: (s) => s === 'QUEUED' || s === 'RUNNING' },
]

function formatDuration(ms: number | null): string {
  if (ms == null) return '—'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function relTime(d: Date | string): string {
  return formatDistanceToNow(new Date(d), { addSuffix: true })
}

// Walk into the executor's common envelopes and extract the human-readable
// payload. The executor stores:
//   PROMPT_ONLY → { result: "<text>" }
//   HTTP        → { result: { status, body } }     (body may be string or JSON)
//   CHAIN       → { result: { steps, final } }     (recurse into final)
// We intentionally return null for structured bodies so the UI can show
// "structured data — see Details tab" instead of dumping raw JSON on
// non-technical users.
function extractFriendlyText(out: unknown): string | null {
  if (out == null) return null
  if (typeof out === 'string') return out.length > 0 ? out : null
  if (typeof out === 'number' || typeof out === 'boolean') return String(out)
  if (typeof out !== 'object') return null

  const obj = out as Record<string, unknown>

  // Top-level executor envelope
  if ('result' in obj && Object.keys(obj).length === 1) {
    return extractFriendlyText(obj.result)
  }
  // CHAIN envelope: final is the last step's unwrapped result
  if ('final' in obj) return extractFriendlyText(obj.final)
  // HTTP envelope: only treat string body as friendly. JSON body is structured.
  if ('body' in obj && 'status' in obj) {
    if (typeof obj.body === 'string') return obj.body
    return null
  }
  // Some legacy outputs use { text: "..." }
  if (typeof obj.text === 'string' && obj.text.length > 0) return obj.text
  return null
}

interface Props {
  skillId: string
}

export function SkillRunsPanel({ skillId }: Props) {
  const [runs, setRuns] = useState<SkillRunSummary[] | null>(null)
  const [filter, setFilter] = useState<FilterKey>('all')
  const [refreshing, startRefresh] = useTransition()
  const [openRunId, setOpenRunId] = useState<string | null>(null)

  const load = () => {
    startRefresh(async () => {
      try {
        const rs = await listOwnedSkillRuns(skillId, { limit: 50 })
        setRuns(rs)
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Failed to load runs')
      }
    })
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skillId])

  const filtered = (runs ?? []).filter((r) => FILTERS.find((f) => f.key === filter)!.match(r.status))
  const counts = FILTERS.reduce<Record<FilterKey, number>>((acc, f) => {
    acc[f.key] = (runs ?? []).filter((r) => f.match(r.status)).length
    return acc
  }, { all: 0, completed: 0, failed: 0, active: 0 })

  return (
    <>
      <Card className="!py-0 overflow-hidden relative">
        {/* subtle corner glow on the card itself */}
        <div className="pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-50 bg-primary/15" />

        <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 sm:p-5 border-b border-border/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
              <History className="h-[18px] w-[18px]" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <p className="inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
                <Sparkles className="h-2.5 w-2.5 text-primary" />
                <span>Run history</span>
              </p>
              <h3 className="text-[15px] font-semibold tracking-tight">Recent Runs</h3>
              <p className="text-xs text-muted-foreground/90 mt-0.5">
                Test runs, schedules &amp; manual triggers — agent-invoked runs live in the chat
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-1">
              {FILTERS.map(({ key, label }) => {
                const active = filter === key
                return (
                  <button
                    key={key}
                    onClick={() => setFilter(key)}
                    className={`relative h-7 rounded-md px-2.5 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-card text-foreground shadow-xs ring-1 ring-inset ring-border/60'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {label}
                    <span className="ml-1.5 tabular-nums opacity-70">{counts[key]}</span>
                  </button>
                )
              })}
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-7 rounded-lg gap-1 text-xs"
              onClick={load}
              disabled={refreshing}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </div>

        {runs === null ? (
          <div className="relative flex items-center justify-center py-16 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            Loading runs…
          </div>
        ) : filtered.length === 0 ? (
          <div className="relative flex flex-col items-center justify-center text-center py-14 px-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-muted/50 text-muted-foreground ring-1 ring-inset ring-border/60 mb-3">
              <Inbox className="h-5 w-5" strokeWidth={2} />
            </div>
            <p className="inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90 mb-1.5">
              <Sparkles className="h-2.5 w-2.5 text-primary" />
              <span>Nothing here yet</span>
            </p>
            <h4 className="text-sm font-semibold">
              {filter === 'all' ? 'No runs yet' : `No ${filter} runs`}
            </h4>
            <p className="text-xs text-muted-foreground mt-1 max-w-sm">
              {filter === 'all'
                ? 'Use Test Run above or set up a Schedule — completed runs land here for review.'
                : 'Switch the filter to see runs in other states.'}
            </p>
          </div>
        ) : (
          <div className="relative divide-y divide-border/60">
            {filtered.map((run) => {
              const meta = STATUS_META[run.status]
              const Icon = meta.icon
              const spinning = run.status === 'RUNNING'
              const isFailed = run.status === 'FAILED' || run.status === 'TIMEOUT' || run.status === 'CANCELLED'
              return (
                <button
                  key={run.id}
                  onClick={() => setOpenRunId(run.id)}
                  className="group w-full text-left grid grid-cols-[auto_1fr_auto_auto] items-center gap-3 sm:gap-4 px-4 sm:px-5 py-3.5 hover:bg-muted/40 transition-colors"
                >
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset tabular-nums ${meta.chip}`}
                  >
                    {spinning ? (
                      <Icon className="h-3 w-3 animate-spin" strokeWidth={2.4} />
                    ) : (
                      <span className={`relative flex h-1.5 w-1.5 rounded-full ${meta.dot}`}>
                        {run.status === 'RUNNING' && (
                          <span className={`absolute inset-0 rounded-full ${meta.dot} animate-ping opacity-75`} />
                        )}
                      </span>
                    )}
                    {meta.label}
                  </span>
                  <div className="min-w-0">
                    <div className={`text-[13px] font-medium truncate ${isFailed ? 'text-rose-500' : 'text-foreground'}`}>
                      {isFailed && run.errorPreview
                        ? run.errorPreview
                        : run.hasOutput
                          ? 'Output ready — click to view'
                          : run.status === 'QUEUED' || run.status === 'RUNNING'
                            ? 'Working on it…'
                            : 'No output captured'}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                      <span>{relTime(run.queuedAt)}</span>
                      {run.client && (
                        <>
                          <span className="opacity-50">·</span>
                          <span className="truncate">{run.client.name}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="hidden sm:flex items-center gap-3 text-[11px] text-muted-foreground tabular-nums">
                    <span title="Duration">{formatDuration(run.durationMs)}</span>
                    <span className="opacity-50">·</span>
                    <span title="Cost">
                      {run.costCents != null ? formatCostCents(run.costCents) : '—'}
                    </span>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground/50 group-hover:text-foreground group-hover:translate-x-0.5 transition-all" />
                </button>
              )
            })}
          </div>
        )}
      </Card>

      <RunDetailSheet
        runId={openRunId}
        onClose={() => setOpenRunId(null)}
      />
    </>
  )
}

type FullRun = NonNullable<Awaited<ReturnType<typeof getSkillRun>>>

function RunDetailSheet({ runId, onClose }: { runId: string | null; onClose: () => void }) {
  const [run, setRun] = useState<FullRun | null>(null)
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [tab, setTab] = useState<'result' | 'details'>('result')

  useEffect(() => {
    if (!runId) {
      setRun(null)
      setTab('result')
      return
    }
    let cancelled = false
    setLoading(true)
    getSkillRun(runId)
      .then((r) => {
        if (cancelled) return
        setRun(r)
      })
      .catch((e) => {
        if (!cancelled) toast.error(e instanceof Error ? e.message : 'Failed to load run')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [runId])

  const open = runId !== null
  const friendlyText = run ? extractFriendlyText(run.output) : null
  const inputText = run ? JSON.stringify(run.input ?? {}, null, 2) : ''
  const rawOutputText = run && run.output != null
    ? (() => {
        try {
          return JSON.stringify(run.output, null, 2)
        } catch {
          return String(run.output)
        }
      })()
    : ''

  const copyOutput = async () => {
    if (!friendlyText) return
    try {
      await navigator.clipboard.writeText(friendlyText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Copy failed')
    }
  }

  const meta = run ? STATUS_META[run.status] : null

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <SheetContent
        side="right"
        className="!w-full !max-w-[min(820px,92vw)] sm:!max-w-[min(820px,92vw)] p-0 flex flex-col gap-0 bg-background"
      >
        {/* Header with corner glow */}
        <div className="relative shrink-0 border-b border-border/60 overflow-hidden">
          <div className="pointer-events-none absolute -top-16 -right-12 h-40 w-40 rounded-full blur-3xl opacity-60 bg-primary/15" />
          <div className="relative flex items-start gap-3 p-5 pr-12">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
              <History className="h-[19px] w-[19px]" strokeWidth={2} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
                <Sparkles className="h-2.5 w-2.5 text-primary" />
                <span>Run details</span>
              </p>
              <SheetTitle className="text-[17px] font-semibold tracking-tight truncate mt-0.5">
                {run?.skill?.displayName ?? 'Skill run'}
              </SheetTitle>
              {run && meta && (
                <div className="mt-2 flex flex-wrap items-center gap-2 gap-y-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${meta.chip}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                    {meta.label}
                  </span>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
                    <span>{relTime(run.queuedAt)}</span>
                    <span className="opacity-50">·</span>
                    <span>{formatDuration(run.durationMs)}</span>
                    {run.costCents != null && (
                      <>
                        <span className="opacity-50">·</span>
                        <span>{formatCostCents(run.costCents)}</span>
                      </>
                    )}
                    {run.tokensUsed != null && (
                      <>
                        <span className="opacity-50">·</span>
                        <span>{run.tokensUsed.toLocaleString()} tok</span>
                      </>
                    )}
                    {run.client && (
                      <>
                        <span className="opacity-50">·</span>
                        <span className="truncate">{run.client.name}</span>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          {loading || !run ? (
            <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Loading run…
            </div>
          ) : (
            <Tabs
              value={tab}
              onValueChange={(v) => setTab(v as typeof tab)}
              className="flex-1 min-h-0 flex flex-col gap-0"
            >
              <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 border-b border-border/60 shrink-0">
                <TabsList className="h-9 rounded-lg bg-muted/50 ring-1 ring-inset ring-border/60 p-1">
                  <TabsTrigger
                    value="result"
                    className="h-7 gap-1.5 rounded-md px-3 text-xs font-medium data-[state=active]:bg-card data-[state=active]:shadow-sm data-[state=active]:ring-1 data-[state=active]:ring-inset data-[state=active]:ring-border/60"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Result
                  </TabsTrigger>
                  <TabsTrigger
                    value="details"
                    className="h-7 gap-1.5 rounded-md px-3 text-xs font-medium data-[state=active]:bg-card data-[state=active]:shadow-sm data-[state=active]:ring-1 data-[state=active]:ring-inset data-[state=active]:ring-border/60"
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    Details
                  </TabsTrigger>
                </TabsList>
                {tab === 'result' && friendlyText && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 rounded-lg gap-1.5 text-xs"
                    onClick={copyOutput}
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                )}
              </div>

              <div className="flex-1 min-h-0 overflow-auto">
                <TabsContent value="result" className="m-0 p-5 outline-none focus-visible:outline-none">
                  {/* Failure banner */}
                  {run.status !== 'COMPLETED' && (
                    <div
                      className={`mb-5 rounded-xl p-3.5 text-sm ring-1 ring-inset ${
                        run.status === 'FAILED' || run.status === 'TIMEOUT'
                          ? 'bg-rose-500/10 text-rose-500 ring-rose-500/25'
                          : run.status === 'RUNNING' || run.status === 'QUEUED'
                            ? 'bg-primary/10 text-primary ring-primary/25'
                            : 'bg-amber-500/10 text-amber-500 ring-amber-500/25'
                      }`}
                    >
                      <div className="font-semibold mb-0.5">{STATUS_META[run.status].label}</div>
                      {run.error && (
                        <div className="text-xs opacity-90 whitespace-pre-wrap font-mono">{run.error}</div>
                      )}
                      {!run.error && (run.status === 'RUNNING' || run.status === 'QUEUED') && (
                        <div className="text-xs opacity-90">
                          This run is still in progress. Refresh shortly to see the output.
                        </div>
                      )}
                    </div>
                  )}

                  {friendlyText ? (
                    <div className="rounded-xl border border-border/60 bg-card/40 p-5 text-[14px] leading-[1.65] text-foreground/95 max-w-none">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm, remarkBreaks]}
                        components={{
                          // Paragraphs preserve the LLM's whitespace exactly —
                          // matches the Test Run panel's verbatim behavior so
                          // unformatted prose still reads on separate lines.
                          p: ({ children }) => (
                            <p
                              className="my-2 first:mt-0 last:mb-0 leading-[1.65]"
                              style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                            >
                              {children}
                            </p>
                          ),
                          h1: ({ children }) => (
                            <h1 className="mt-6 mb-3 first:mt-0 text-[20px] font-bold tracking-tight text-foreground">
                              {children}
                            </h1>
                          ),
                          h2: ({ children }) => (
                            <h2 className="mt-6 mb-2.5 first:mt-0 text-[17px] font-semibold tracking-tight text-foreground border-b border-border/50 pb-1.5">
                              {children}
                            </h2>
                          ),
                          h3: ({ children }) => (
                            <h3 className="mt-5 mb-2 first:mt-0 text-[15px] font-semibold tracking-tight text-foreground">
                              {children}
                            </h3>
                          ),
                          h4: ({ children }) => (
                            <h4 className="mt-4 mb-1.5 first:mt-0 text-[14px] font-semibold tracking-tight text-foreground">
                              {children}
                            </h4>
                          ),
                          ul: ({ children }) => (
                            <ul className="my-3 ml-5 list-disc space-y-1.5 marker:text-primary/70">{children}</ul>
                          ),
                          ol: ({ children }) => (
                            <ol className="my-3 ml-5 list-decimal space-y-1.5 marker:font-semibold marker:text-primary">{children}</ol>
                          ),
                          li: ({ children }) => (
                            <li className="leading-[1.6] pl-1">{children}</li>
                          ),
                          strong: ({ children }) => (
                            <strong className="font-semibold text-foreground">{children}</strong>
                          ),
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
                          blockquote: ({ children }) => (
                            <blockquote className="my-3 border-l-2 border-primary/40 bg-muted/30 pl-3 pr-3 py-2 text-foreground/85 italic rounded-r-md">
                              {children}
                            </blockquote>
                          ),
                          hr: () => <hr className="my-5 border-border/60" />,
                          table: ({ children }) => (
                            <div className="my-3 overflow-x-auto rounded-lg border border-border/60">
                              <table className="w-full text-[13px] border-collapse">{children}</table>
                            </div>
                          ),
                          thead: ({ children }) => (
                            <thead className="bg-muted/40 text-muted-foreground">{children}</thead>
                          ),
                          th: ({ children }) => (
                            <th className="px-3 py-2 text-left font-semibold border-b border-border/60">{children}</th>
                          ),
                          td: ({ children }) => (
                            <td className="px-3 py-2 border-b border-border/40 align-top">{children}</td>
                          ),
                          pre: ({ children }) => (
                            <pre
                              className="my-3 rounded-lg border border-border/60 bg-muted/40 p-3 text-[12.5px] overflow-x-auto"
                              style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'break-word' }}
                            >
                              {children}
                            </pre>
                          ),
                          code: ({ children, className }) => {
                            const isBlock = className?.includes('language-')
                            return (
                              <code
                                className={
                                  isBlock
                                    ? className
                                    : 'rounded bg-muted/60 px-1.5 py-0.5 text-[12.5px] font-mono text-foreground/90'
                                }
                                style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'break-word' }}
                              >
                                {children}
                              </code>
                            )
                          },
                        }}
                      >
                        {friendlyText}
                      </ReactMarkdown>
                    </div>
                  ) : run.status === 'COMPLETED' && rawOutputText ? (
                    <StructuredFallback onSeeDetails={() => setTab('details')} />
                  ) : run.status === 'COMPLETED' ? (
                    <EmptyState
                      title="No output captured"
                      hint="The skill ran successfully but didn't produce text output."
                    />
                  ) : null}
                </TabsContent>

                <TabsContent value="details" className="m-0 p-5 space-y-5 outline-none focus-visible:outline-none">
                  <DetailsBlock label="Input" value={inputText || '{}'} />
                  <DetailsBlock
                    label="Raw output"
                    value={rawOutputText || '—'}
                    muted={!rawOutputText}
                  />
                  <div className="grid grid-cols-2 gap-3 text-[11px]">
                    <Metric label="Run ID" value={<span className="font-mono">{run.id}</span>} />
                    <Metric label="Status" value={STATUS_META[run.status].label} />
                    <Metric label="Queued" value={new Date(run.queuedAt).toLocaleString()} />
                    {run.completedAt && (
                      <Metric label="Completed" value={new Date(run.completedAt).toLocaleString()} />
                    )}
                  </div>
                </TabsContent>
              </div>
            </Tabs>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border/60 bg-muted/20 px-6 py-10 flex flex-col items-center text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted/50 text-muted-foreground ring-1 ring-inset ring-border/60 mb-2.5">
        <Inbox className="h-4 w-4" />
      </div>
      <h5 className="text-sm font-semibold">{title}</h5>
      <p className="text-xs text-muted-foreground mt-1 max-w-xs">{hint}</p>
    </div>
  )
}

function StructuredFallback({ onSeeDetails }: { onSeeDetails: () => void }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/40 px-6 py-10 flex flex-col items-center text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 mb-2.5">
        <Code2 className="h-4 w-4" />
      </div>
      <h5 className="text-sm font-semibold">Structured data result</h5>
      <p className="text-xs text-muted-foreground mt-1 max-w-sm">
        This run returned structured data (e.g. an API response) rather than readable text.
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={onSeeDetails}
        className="mt-4 h-8 rounded-lg gap-1.5 text-xs"
      >
        <Code2 className="h-3.5 w-3.5" />
        Open Details
      </Button>
    </div>
  )
}

function DetailsBlock({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <section>
      <h4 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground mb-2">
        {label}
      </h4>
      <pre
        className={`rounded-xl border border-border/60 bg-muted/30 p-4 text-[12px] leading-relaxed font-mono whitespace-pre-wrap break-words overflow-x-auto ${
          muted ? 'text-muted-foreground/70 italic' : ''
        }`}
      >
        {value}
      </pre>
    </section>
  )
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2">
      <div className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground/80">{label}</div>
      <div className="mt-0.5 text-foreground/90 truncate">{value}</div>
    </div>
  )
}
