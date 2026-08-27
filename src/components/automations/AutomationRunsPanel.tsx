'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { History, CheckCircle2, XCircle, Loader2, ExternalLink } from 'lucide-react'
import { listAutomationRuns } from '@/actions/automations'

type Run = Awaited<ReturnType<typeof listAutomationRuns>>['runs'][number]

const STATUS_META: Record<string, { cls: string; iconCls: string; label: string }> = {
  COMPLETED: { cls: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25', iconCls: 'text-emerald-500', label: 'Completed' },
  FAILED: { cls: 'bg-rose-500/12 text-rose-500 ring-rose-500/25', iconCls: 'text-rose-500', label: 'Failed' },
  CANCELLED: { cls: 'bg-rose-500/12 text-rose-500 ring-rose-500/25', iconCls: 'text-rose-500', label: 'Cancelled' },
  TIMEOUT: { cls: 'bg-rose-500/12 text-rose-500 ring-rose-500/25', iconCls: 'text-rose-500', label: 'Timeout' },
  RUNNING: { cls: 'bg-primary/12 text-primary ring-primary/25', iconCls: 'text-primary', label: 'Running' },
  QUEUED: { cls: 'bg-muted/60 text-muted-foreground ring-border/60', iconCls: 'text-muted-foreground', label: 'Queued' },
}

const FAIL_STATUSES = new Set(['FAILED', 'CANCELLED', 'TIMEOUT'])

function oneLine(output: unknown): string {
  if (output == null) return ''
  // SkillRun.output is typically `{ result: "..." }`; fall back to the raw value.
  const raw =
    typeof output === 'string'
      ? output
      : typeof (output as { result?: unknown }).result === 'string'
        ? (output as { result: string }).result
        : JSON.stringify(output)
  const collapsed = raw.replace(/\s*\n+\s*/g, ' · ').trim()
  return collapsed.length > 200 ? `${collapsed.slice(0, 199)}…` : collapsed
}

export function AutomationRunsPanel({ automationId }: { automationId: string }) {
  const [runs, setRuns] = useState<Run[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [pending, start] = useTransition()

  useEffect(() => {
    listAutomationRuns(automationId, { limit: 20 }).then((r) => {
      setRuns(r.runs)
      setHasMore(r.hasMore)
      setLoading(false)
    })
  }, [automationId])

  const loadMore = () => {
    const cursor = runs[runs.length - 1]?.id
    if (!cursor) return
    start(async () => {
      const r = await listAutomationRuns(automationId, { limit: 20, cursor })
      setRuns((prev) => [...prev, ...r.runs])
      setHasMore(r.hasMore)
    })
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading runs…
      </div>
    )
  }

  if (runs.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-16 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted/60 ring-1 ring-inset ring-border/60">
          <History className="h-5 w-5 text-muted-foreground" />
        </div>
        <p className="text-sm font-semibold">No runs yet</p>
        <p className="max-w-xs text-xs text-muted-foreground">
          Enroll clients on the Clients tab and use “Run now”, or wait for the schedule. Results land on each client’s board.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {runs.map((run) => {
        const meta = STATUS_META[run.status] ?? STATUS_META.QUEUED
        const Icon = run.status === 'COMPLETED' ? CheckCircle2 : FAIL_STATUSES.has(run.status) ? XCircle : Loader2
        const projectId = run.clientAccount?.project?.id
        return (
          <div
            key={run.id}
            className="flex items-start gap-3 rounded-xl border border-border/50 bg-background/40 p-3.5"
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${meta.iconCls}`} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">
                  {run.clientAccount?.businessName ?? 'Unknown client'}
                </span>
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${meta.cls}`}>
                  {meta.label}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatDistanceToNow(new Date(run.queuedAt), { addSuffix: true })}
                </span>
                {projectId && (
                  <Link
                    href={`/projects/${projectId}`}
                    className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  >
                    Board <ExternalLink className="h-3 w-3" />
                  </Link>
                )}
              </div>
              {(run.error || oneLine(run.output)) && (
                <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {run.error ? `Error: ${run.error}` : oneLine(run.output)}
                </p>
              )}
            </div>
          </div>
        )
      })}
      {hasMore && (
        <button
          onClick={loadMore}
          disabled={pending}
          className="mx-auto mt-2 flex items-center gap-2 rounded-full border border-border/60 px-4 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
        >
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          Load more
        </button>
      )}
    </div>
  )
}
