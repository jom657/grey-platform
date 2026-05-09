'use client'

import { useEffect, useState, useCallback, useMemo } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  RefreshCw, XCircle, RotateCcw, Activity, Inbox, Loader2,
  CheckCircle2, AlertTriangle, Ban, Timer,
} from 'lucide-react'
import { cancelSkillRun, retrySkillRun } from '@/actions/agents/queue'
import { formatCostCents } from '@/lib/agents/cost-calculator'

type RunStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'TIMEOUT'

interface SkillRunRow {
  id: string
  skillName: string
  status: RunStatus
  queuedAt: Date | string
  startedAt: Date | string | null
  completedAt: Date | string | null
  durationMs: number | null
  tokensUsed: number | null
  costCents: number | null
  error: string | null
  skill: { displayName: string } | null
  agent: { name: string; avatarEmoji: string | null } | null
  client: { name: string } | null
}

const STATUS_META: Record<RunStatus, { chip: string; icon: React.ElementType; dot: string }> = {
  QUEUED:    { chip: 'bg-muted/60 text-muted-foreground ring-border/60',         icon: Timer,       dot: 'bg-muted-foreground/60' },
  RUNNING:   { chip: 'bg-primary/12 text-primary ring-primary/25',                icon: Loader2,     dot: 'bg-primary' },
  COMPLETED: { chip: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25',    icon: CheckCircle2, dot: 'bg-emerald-500' },
  FAILED:    { chip: 'bg-rose-500/12 text-rose-500 ring-rose-500/25',             icon: AlertTriangle, dot: 'bg-rose-500' },
  CANCELLED: { chip: 'bg-amber-500/12 text-amber-500 ring-amber-500/25',          icon: Ban,         dot: 'bg-amber-500' },
  TIMEOUT:   { chip: 'bg-amber-500/12 text-amber-500 ring-amber-500/25',          icon: Timer,       dot: 'bg-amber-500' },
}

type FilterKey = 'all' | 'active' | 'completed' | 'failed'

const FILTERS: { key: FilterKey; label: string; match: (s: RunStatus) => boolean }[] = [
  { key: 'all',       label: 'All',       match: () => true },
  { key: 'active',    label: 'Active',    match: (s) => s === 'QUEUED' || s === 'RUNNING' },
  { key: 'completed', label: 'Completed', match: (s) => s === 'COMPLETED' },
  { key: 'failed',    label: 'Failed',    match: (s) => s === 'FAILED' || s === 'CANCELLED' || s === 'TIMEOUT' },
]

function formatDuration(ms: number | null): string {
  if (ms === null) return '—'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function formatTime(val: Date | string | null): string {
  if (!val) return '—'
  return new Date(val).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

interface Props {
  initialRuns: SkillRunRow[]
}

export function TaskQueueTable({ initialRuns }: Props) {
  const [runs, setRuns] = useState<SkillRunRow[]>(initialRuns)
  const [loading, setLoading] = useState<Record<string, boolean>>({})
  const [live, setLive] = useState(true)
  const [filter, setFilter] = useState<FilterKey>('all')

  useEffect(() => {
    if (!live) return
    const es = new EventSource('/api/agents/queue/events')
    es.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data)
        if (msg.type === 'snapshot') setRuns(msg.runs)
      } catch { /* ignore parse errors */ }
    }
    es.onerror = () => setLive(false)
    return () => es.close()
  }, [live])

  const withLoading = useCallback(async (id: string, fn: () => Promise<void>) => {
    setLoading((prev) => ({ ...prev, [id]: true }))
    try { await fn() } finally {
      setLoading((prev) => ({ ...prev, [id]: false }))
    }
  }, [])

  const handleCancel = (id: string) => withLoading(id, async () => {
    const result = await cancelSkillRun(id)
    if ('error' in result) toast.error(result.error)
    else toast.success('Job cancelled')
  })

  const handleRetry = (id: string) => withLoading(id, async () => {
    const result = await retrySkillRun(id)
    if ('error' in result) toast.error(result.error)
    else toast.success('Job re-queued')
  })

  const counts = useMemo(() => {
    return FILTERS.reduce<Record<FilterKey, number>>((acc, f) => {
      acc[f.key] = runs.filter((r) => f.match(r.status)).length
      return acc
    }, { all: 0, active: 0, completed: 0, failed: 0 })
  }, [runs])

  const filteredRuns = runs.filter((r) => FILTERS.find((f) => f.key === filter)!.match(r.status))

  return (
    <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
      <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl" />
      <span aria-hidden className="pointer-events-none absolute -bottom-24 -left-24 h-44 w-44 rounded-full bg-cyan-500/[0.04] blur-3xl" />

      {/* Section header */}
      <div className="relative flex items-center justify-between gap-3 px-4 sm:px-5 py-4 border-b border-border/50 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <Activity className="h-[15px] w-[15px]" />
          </div>
          <h2 className="text-[14px] font-semibold tracking-tight">Activity Stream</h2>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${
            live
              ? 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25'
              : 'bg-muted/70 text-muted-foreground ring-border/60'
          }`}>
            <span className="relative flex h-1.5 w-1.5">
              {live && (
                <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-60 animate-ping" />
              )}
              <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${live ? 'bg-emerald-500' : 'bg-muted-foreground/60'}`} />
            </span>
            {live ? 'LIVE' : 'OFFLINE'}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Filter chips */}
          <div className="flex items-center rounded-lg border border-border/60 bg-muted/40 p-0.5">
            {FILTERS.map(({ key, label }) => {
              const active = filter === key
              return (
                <button
                  key={key}
                  onClick={() => setFilter(key)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-all ${
                    active
                      ? 'bg-card text-foreground shadow-xs ring-1 ring-inset ring-border/60'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                  {counts[key] > 0 && (
                    <span className={`ml-1.5 tabular-nums text-[10px] ${active ? 'text-primary' : 'text-muted-foreground'}`}>
                      {counts[key]}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {!live && (
            <Button size="sm" variant="outline" className="h-7 rounded-lg gap-1 text-xs" onClick={() => setLive(true)}>
              <RefreshCw className="h-3 w-3" /> Reconnect
            </Button>
          )}
        </div>
      </div>

      {/* Empty state */}
      {filteredRuns.length === 0 ? (
        <div className="relative flex flex-col items-center justify-center text-center py-16 px-6">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 mb-3 ring-1 ring-inset ring-primary/20">
            <Inbox className="h-6 w-6 text-primary" strokeWidth={2} />
          </div>
          <p className="text-sm font-semibold text-foreground">
            {filter === 'all' ? 'No skill runs yet' : `No ${filter} runs`}
          </p>
          <p className="text-[12px] text-muted-foreground mt-1 max-w-sm">
            {filter === 'all'
              ? 'Skill executions will appear here in real time as agents queue and run them.'
              : 'Switch the filter to see runs in other states.'}
          </p>
        </div>
      ) : (
        <div className="relative overflow-x-auto scroll-modern">
          <table className="w-full text-sm">
            <thead>
              <tr className="relative bg-gradient-to-b from-primary/[0.05] via-muted/30 to-transparent border-b border-border/50 [&_th]:h-11 [&_th+th]:border-l [&_th+th]:border-foreground/[0.04]">
                <th className="text-left px-4 sm:px-5 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">Skill</th>
                <th className="text-left px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">Agent / Client</th>
                <th className="text-left px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">Status</th>
                <th className="text-left px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">Queued</th>
                <th className="text-right px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">Duration</th>
                <th className="text-right px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">Cost</th>
                <th className="px-4" />
              </tr>
            </thead>
            <tbody>
              {filteredRuns.map((run) => {
                const meta = STATUS_META[run.status]
                const StatusIcon = meta.icon
                return (
                  <tr
                    key={run.id}
                    className="group relative h-[64px] border-b border-border/30 last:border-0 transition-colors hover:bg-muted/30 after:content-[''] after:absolute after:left-0 after:top-1.5 after:bottom-1.5 after:w-[2px] after:rounded-r-full after:bg-gradient-to-b after:from-primary/0 after:via-primary after:to-primary/0 after:opacity-0 after:transition-opacity after:duration-300 hover:after:opacity-100 after:pointer-events-none after:z-[1]"
                  >
                    <td className="px-4 sm:px-5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className={`relative flex h-1.5 w-1.5 shrink-0 ${run.status === 'RUNNING' ? '' : ''}`}>
                          {run.status === 'RUNNING' && (
                            <span className="absolute inline-flex h-full w-full rounded-full bg-primary opacity-60 animate-ping" />
                          )}
                          <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-[13px] text-foreground truncate leading-tight">{run.skill?.displayName ?? run.skillName}</div>
                          {run.error && (
                            <div className="text-[11px] text-rose-500 mt-0.5 max-w-xs truncate" title={run.error}>
                              {run.error}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4">
                      {run.agent ? (
                        <div className="flex items-center gap-1.5 text-[13px] text-foreground/85">
                          {run.agent.avatarEmoji && <span className="text-[14px] leading-none">{run.agent.avatarEmoji}</span>}
                          <span className="truncate">{run.agent.name}</span>
                        </div>
                      ) : (
                        <span className="text-[11px] text-muted-foreground italic">manual</span>
                      )}
                      {run.client && (
                        <div className="text-[11px] text-muted-foreground mt-0.5 truncate">{run.client.name}</div>
                      )}
                    </td>
                    <td className="px-4">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-[0.06em] ring-1 ring-inset ${meta.chip}`}>
                        <StatusIcon className={`h-3 w-3 ${run.status === 'RUNNING' ? 'animate-spin' : ''}`} />
                        {run.status}
                      </span>
                    </td>
                    <td className="px-4 text-muted-foreground text-xs tabular-nums">
                      {formatTime(run.queuedAt)}
                    </td>
                    <td className="px-4 text-right tabular-nums text-xs text-muted-foreground">
                      {formatDuration(run.durationMs)}
                    </td>
                    <td className="px-4 text-right tabular-nums text-xs text-muted-foreground">
                      {run.costCents != null ? formatCostCents(run.costCents) : '—'}
                    </td>
                    <td className="relative z-10 px-4">
                      <div className="flex gap-1 justify-end opacity-0 group-hover:opacity-100 transition-opacity">
                        {(run.status === 'QUEUED' || run.status === 'RUNNING') && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-rose-500 hover:text-rose-500 hover:bg-rose-500/10"
                            disabled={loading[run.id]}
                            onClick={() => handleCancel(run.id)}
                            title="Cancel"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {(run.status === 'FAILED' || run.status === 'CANCELLED' || run.status === 'TIMEOUT') && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-primary hover:text-primary hover:bg-primary/10"
                            disabled={loading[run.id]}
                            onClick={() => handleRetry(run.id)}
                            title="Retry"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
