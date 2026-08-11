'use client'

import { useEffect, useMemo, useState, useTransition, useCallback } from 'react'
import { toast } from 'sonner'
import {
  AlertTriangle,
  Play,
  Loader2,
  FileText,
  Search,
  Plus,
  Users,
  Terminal,
  ChevronDown,
} from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AiContextModal } from '@/components/analytics/clients/AiContextModal'
import {
  listAutomationClients,
  setAutomationClientEnrollment,
  runAutomationClientNow,
  listClientRuns,
} from '@/actions/automations'

type Row = { id: string; businessName: string; hasContext: boolean; enrolled: boolean }
type Filter = 'all' | 'enrolled' | 'context' | 'no-context'
type RunLog = Awaited<ReturnType<typeof listClientRuns>>[number]

function initials(name: string) {
  const parts = name.replace(/[^a-zA-Z0-9 ]/g, ' ').trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

function runText(run: RunLog): string {
  if (run.error) return run.error
  const o = run.output as { result?: unknown } | null
  if (o && typeof o.result === 'string') return o.result
  return '(no output)'
}

const STATUS_STYLE: Record<string, string> = {
  COMPLETED: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25',
  FAILED: 'bg-destructive/15 text-destructive ring-destructive/30',
  TIMEOUT: 'bg-destructive/15 text-destructive ring-destructive/30',
  CANCELLED: 'bg-muted text-muted-foreground ring-border/60',
  RUNNING: 'bg-amber-500/12 text-amber-500 ring-amber-500/25',
  QUEUED: 'bg-muted text-muted-foreground ring-border/60',
}

export function AutomationClientsPanel({ automationId }: { automationId: string }) {
  const [rows, setRows] = useState<Row[]>([])
  const [loaded, setLoaded] = useState(false)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [ctxClient, setCtxClient] = useState<{ id: string; businessName: string } | null>(null)
  const [openLogsId, setOpenLogsId] = useState<string | null>(null)
  const [logsById, setLogsById] = useState<Record<string, RunLog[]>>({})
  const [logsLoadingId, setLogsLoadingId] = useState<string | null>(null)
  const [, start] = useTransition()

  const load = useCallback(() => {
    start(async () => {
      setRows(await listAutomationClients(automationId))
      setLoaded(true)
    })
  }, [automationId])
  useEffect(() => {
    load()
  }, [load])

  const fetchLogs = useCallback(
    async (clientAccountId: string) => {
      setLogsLoadingId(clientAccountId)
      try {
        const runs = await listClientRuns(automationId, clientAccountId)
        setLogsById((m) => ({ ...m, [clientAccountId]: runs }))
      } finally {
        setLogsLoadingId(null)
      }
    },
    [automationId],
  )

  const toggleLogs = (clientAccountId: string) => {
    if (openLogsId === clientAccountId) {
      setOpenLogsId(null)
      return
    }
    setOpenLogsId(clientAccountId)
    void fetchLogs(clientAccountId)
  }

  const counts = useMemo(
    () => ({
      all: rows.length,
      enrolled: rows.filter((r) => r.enrolled).length,
      context: rows.filter((r) => r.hasContext).length,
      'no-context': rows.filter((r) => !r.hasContext).length,
    }),
    [rows],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (q && !r.businessName.toLowerCase().includes(q)) return false
      if (filter === 'enrolled') return r.enrolled
      if (filter === 'context') return r.hasContext
      if (filter === 'no-context') return !r.hasContext
      return true
    })
  }, [rows, query, filter])

  const toggle = (clientAccountId: string, enabled: boolean) =>
    start(async () => {
      const res = await setAutomationClientEnrollment(automationId, clientAccountId, enabled)
      if (!res.ok) {
        toast.error('Failed')
        return
      }
      setRows((rs) => rs.map((r) => (r.id === clientAccountId ? { ...r, enrolled: enabled } : r)))
    })

  const runNow = async (clientAccountId: string, businessName: string) => {
    setRunningId(clientAccountId)
    try {
      const res = await runAutomationClientNow(automationId, clientAccountId)
      if (!res.ok) {
        toast.error(res.message ?? 'Run failed')
      } else {
        toast.success(`${businessName}: ${res.message}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Run failed')
    } finally {
      setRunningId(null)
      // Always surface the outcome in the logs panel.
      setOpenLogsId(clientAccountId)
      await fetchLogs(clientAccountId)
    }
  }

  const FILTERS: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'enrolled', label: 'Enrolled' },
    { key: 'context', label: 'Has context' },
    { key: 'no-context', label: 'Needs context' },
  ]

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <p className="inline-flex items-center gap-2 text-[13px] text-muted-foreground">
            <Users className="h-4 w-4 text-primary" />
            <span className="text-foreground font-medium tabular-nums">{counts.enrolled}</span> enrolled
            <span className="text-border">·</span>
            <span className="tabular-nums">{counts.context}</span> with context
            <span className="text-border">·</span>
            <span className="tabular-nums">{counts.all}</span> total
          </p>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search clients…"
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>

        <div className="flex gap-1.5 flex-wrap">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full ring-1 ring-inset transition-colors ${
                filter === f.key
                  ? 'bg-primary/12 text-primary ring-primary/30'
                  : 'ring-border/60 text-muted-foreground hover:bg-muted/40'
              }`}
            >
              {f.label}
              <span className="tabular-nums opacity-70">{counts[f.key]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      <div className="divide-y divide-border/50 rounded-xl border border-border/60 overflow-hidden">
        {filtered.map((r) => {
          const open = openLogsId === r.id
          const logs = logsById[r.id]
          return (
            <div key={r.id} className={r.enrolled ? 'bg-primary/[0.045]' : ''}>
              <div className="group flex items-center gap-3 px-3 sm:px-4 py-2.5 hover:bg-muted/20 transition-colors">
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold ring-1 ring-inset ${
                    r.enrolled
                      ? 'bg-primary/15 text-primary ring-primary/25'
                      : 'bg-muted/60 text-muted-foreground ring-border/60'
                  }`}
                >
                  {initials(r.businessName)}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium truncate">{r.businessName}</span>
                    {r.enrolled && (
                      <span className="text-[10px] font-medium uppercase tracking-wide bg-emerald-500/12 text-emerald-500 ring-1 ring-inset ring-emerald-500/25 px-1.5 py-0.5 rounded-full">
                        Enrolled
                      </span>
                    )}
                    {!r.hasContext && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-amber-500">
                        <AlertTriangle className="h-3 w-3" /> Needs AI context
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    size="sm"
                    variant="ghost"
                    className={`h-7 text-xs gap-1 ${open ? 'text-primary' : 'text-muted-foreground'}`}
                    onClick={() => toggleLogs(r.id)}
                    title="View run logs"
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    Logs
                    <ChevronDown
                      className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`}
                    />
                  </Button>
                  <Button
                    size="sm"
                    variant={r.hasContext ? 'ghost' : 'outline'}
                    className={`h-7 text-xs gap-1 ${
                      r.hasContext
                        ? 'text-muted-foreground'
                        : 'text-primary border-primary/40 hover:bg-primary/10'
                    }`}
                    onClick={() => setCtxClient({ id: r.id, businessName: r.businessName })}
                  >
                    {r.hasContext ? <FileText className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                    {r.hasContext ? 'Context' : 'Add context'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs gap-1"
                    disabled={!r.hasContext || runningId !== null}
                    onClick={() => runNow(r.id, r.businessName)}
                    title="Run this automation for this client now"
                  >
                    {runningId === r.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    Run
                  </Button>
                  <Switch
                    checked={r.enrolled}
                    disabled={!r.hasContext}
                    onCheckedChange={(v) => toggle(r.id, v)}
                    title={r.hasContext ? 'Enroll in this automation' : 'Add AI context to enroll'}
                  />
                </div>
              </div>

              {open && (
                <div className="border-t border-border/40 bg-muted/20 px-3 sm:px-4 py-3">
                  {logsLoadingId === r.id && !logs ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                  ) : !logs || logs.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No runs yet for this client.</p>
                  ) : (
                    <div className="space-y-2">
                      {logs.map((run) => (
                        <div
                          key={run.id}
                          className="rounded-md border border-border/50 bg-background/40 p-2.5 space-y-1.5"
                        >
                          <div className="flex items-center gap-2 flex-wrap text-[11px]">
                            <span
                              className={`px-1.5 py-0.5 rounded font-medium uppercase tracking-wide ring-1 ring-inset ${
                                STATUS_STYLE[run.status] ?? STATUS_STYLE.QUEUED
                              }`}
                            >
                              {run.status}
                            </span>
                            <span className="text-muted-foreground">
                              {formatDistanceToNow(new Date(run.queuedAt), { addSuffix: true })}
                              {run.durationMs != null ? ` · ${(run.durationMs / 1000).toFixed(1)}s` : ''}
                            </span>
                          </div>
                          <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-foreground/80">
                            {runText(run)}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}

        {loaded && filtered.length === 0 && (
          <div className="px-4 py-10 text-center">
            <p className="text-sm text-muted-foreground">
              {rows.length === 0 ? 'No active clients.' : 'No clients match this filter.'}
            </p>
          </div>
        )}
        {!loaded && (
          <div className="px-4 py-10 text-center">
            <Loader2 className="mx-auto h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        )}
      </div>

      <AiContextModal
        open={ctxClient !== null}
        clientId={ctxClient?.id ?? null}
        businessName={ctxClient?.businessName ?? ''}
        onOpenChange={(o) => !o && setCtxClient(null)}
        onSaved={load}
      />
    </div>
  )
}
