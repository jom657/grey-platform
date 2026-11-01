'use client'

import { useEffect, useMemo, useRef, useState, useTransition, useCallback } from 'react'
import { toast } from 'sonner'
import {
  Play,
  Loader2,
  FileText,
  Search,
  Plus,
  Terminal,
  MessageCircle,
  MessageCircleOff,
  Bell,
  BellOff,
  Settings2,
} from 'lucide-react'
import { PhotoSettingsSheet } from './PhotoSettingsSheet'
import { BlogSettingsSheet } from './BlogSettingsSheet'
import { PHOTO_AUTOMATION_KEY } from '@/lib/photos/constants'
import { BLOG_AUTOMATION_KEY } from '@/lib/blog/constants'
import { HIGHLIGHTS_KEY } from '@/lib/highlights/constants'
import { formatDistanceToNow } from 'date-fns'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { ClientBrainSheet } from '@/components/analytics/clients/ClientBrainSheet'
import {
  listAutomationClients,
  setAutomationClientEnrollment,
  setClientWhatsappDigest,
  setClientDiscordDigest,
  startAutomationClientRun,
  listClientRuns,
} from '@/actions/automations'

type Row = {
  id: string
  businessName: string
  hasContext: boolean
  enrolled: boolean
  whatsappDigest: boolean
  discordDigest: boolean
  hasWhatsapp: boolean
  whatsappGroupName: string | null
  cancelled: boolean
  runningSince: Date | null
}

// Which per-client notify toggle this automation surfaces: WhatsApp (Forum
// Mentions) or Discord (Website Maintenance et al.). null = no toggle.
type PerClientChannel = 'whatsapp' | 'discord' | null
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

export function AutomationClientsPanel({
  automationId,
  automationKey,
  perClientChannel = null,
  digestChannel = null,
}: {
  automationId: string
  automationKey?: string
  perClientChannel?: PerClientChannel
  digestChannel?: string | null
}) {
  const [photoFor, setPhotoFor] = useState<{ id: string; name: string } | null>(null)
  const [blogFor, setBlogFor] = useState<{ id: string; name: string } | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [loaded, setLoaded] = useState(false)
  const [startingId, setStartingId] = useState<string | null>(null)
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

  // Cancelled clients are excluded from runs — split them out into their own
  // section so they don't count toward or activate the automation.
  const activeRows = useMemo(() => rows.filter((r) => !r.cancelled), [rows])
  const cancelledRows = useMemo(() => rows.filter((r) => r.cancelled), [rows])

  const counts = useMemo(
    () => ({
      all: activeRows.length,
      enrolled: activeRows.filter((r) => r.enrolled).length,
      context: activeRows.filter((r) => r.hasContext).length,
      'no-context': activeRows.filter((r) => !r.hasContext).length,
    }),
    [activeRows],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return activeRows.filter((r) => {
      if (q && !r.businessName.toLowerCase().includes(q)) return false
      if (filter === 'enrolled') return r.enrolled
      if (filter === 'context') return r.hasContext
      if (filter === 'no-context') return !r.hasContext
      return true
    })
  }, [activeRows, query, filter])

  const toggle = (clientAccountId: string, enabled: boolean) =>
    start(async () => {
      const res = await setAutomationClientEnrollment(automationId, clientAccountId, enabled)
      if (!res.ok) {
        toast.error('Failed')
        return
      }
      setRows((rs) => rs.map((r) => (r.id === clientAccountId ? { ...r, enrolled: enabled } : r)))
    })

  const toggleWhatsapp = (clientAccountId: string, enabled: boolean) =>
    start(async () => {
      const res = await setClientWhatsappDigest(automationId, clientAccountId, enabled)
      if (!res.ok) {
        toast.error('Failed')
        return
      }
      setRows((rs) =>
        rs.map((r) => (r.id === clientAccountId ? { ...r, whatsappDigest: enabled } : r)),
      )
    })

  const toggleDiscord = (clientAccountId: string, enabled: boolean) =>
    start(async () => {
      const res = await setClientDiscordDigest(automationId, clientAccountId, enabled)
      if (!res.ok) {
        toast.error('Failed')
        return
      }
      setRows((rs) =>
        rs.map((r) => (r.id === clientAccountId ? { ...r, discordDigest: enabled } : r)),
      )
    })

  // Runs take minutes and continue on the server. While any is in progress,
  // refresh every 15 s; when one finishes, show its result and open its logs.
  const runningIds = useRef<Set<string>>(new Set())
  const refreshRuns = useCallback(async () => {
    let next: Row[]
    try {
      next = await listAutomationClients(automationId)
    } catch {
      return
    }
    setRows(next)
    const nowRunning = new Set(next.filter((r) => r.runningSince).map((r) => r.id))
    for (const id of runningIds.current) {
      if (nowRunning.has(id)) continue
      const name = next.find((r) => r.id === id)?.businessName ?? 'Client'
      try {
        const [latest] = await listClientRuns(automationId, id)
        const result = (latest?.output as { result?: unknown } | null)?.result
        const text = (typeof result === 'string' ? result : (latest?.error ?? '')).split('\n')[0].trim()
        const ok = latest?.status === 'COMPLETED' && !/^BLOCKED\b/.test(text)
        if (ok) toast.success(`${name}: ${text || 'run finished'}`)
        else toast.error(`${name}: ${text || 'run failed'}`)
      } catch {
        /* the logs panel still shows the outcome */
      }
      setOpenLogsId(id)
      void fetchLogs(id)
    }
    runningIds.current = nowRunning
  }, [automationId, fetchLogs])

  const anyRunning = rows.some((r) => r.runningSince)
  useEffect(() => {
    runningIds.current = new Set(rows.filter((r) => r.runningSince).map((r) => r.id))
  }, [rows])
  useEffect(() => {
    if (!anyRunning) return
    const t = setInterval(refreshRuns, 15_000)
    return () => clearInterval(t)
  }, [anyRunning, refreshRuns])

  const runNow = async (clientAccountId: string, businessName: string) => {
    setStartingId(clientAccountId)
    try {
      const res = await startAutomationClientRun(automationId, clientAccountId)
      if (!res.ok) toast.error(`${businessName}: ${res.message}`)
      else toast.success(`${businessName}: ${res.message}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't start the run")
    } finally {
      setStartingId(null)
      // Show the run (and "Running…") in the logs panel right away.
      setOpenLogsId(clientAccountId)
      await fetchLogs(clientAccountId)
      try {
        setRows(await listAutomationClients(automationId))
      } catch {
        /* next refresh picks it up */
      }
    }
  }

  // `hasContext` means "can enroll / run": AI Context for most automations, a
  // linked analytics client for Monthly Highlights.
  const needsAnalytics = automationKey === HIGHLIGHTS_KEY
  const words = needsAnalytics
    ? {
        has: 'Linked to analytics',
        needs: 'Not linked',
        dot: 'Not linked to an analytics client',
        enroll: 'Link this client to analytics to enroll',
        run: 'Draft last month now',
        runBlocked: 'Link this client to analytics first',
      }
    : {
        has: 'Has context',
        needs: 'Needs context',
        dot: 'Needs AI context to enroll or run',
        enroll: 'Add AI context to enroll',
        run: 'Run scan now for this client',
        runBlocked: 'Add AI context first to run',
      }
  const FILTERS: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'enrolled', label: 'Enrolled' },
    { key: 'context', label: words.has },
    { key: 'no-context', label: words.needs },
  ]

  return (
    <TooltipProvider delayDuration={200}>
    <div className="space-y-4">
      {/* Toolbar — filter pills carry the counts; search on the right */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs ring-1 ring-inset transition-colors ${
                filter === f.key
                  ? 'bg-primary/12 text-primary ring-primary/30'
                  : 'text-muted-foreground ring-border/60 hover:bg-muted/40'
              }`}
            >
              {f.label}
              <span className="tabular-nums opacity-70">{counts[f.key]}</span>
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clients…"
            className="h-8 pl-8 text-xs"
          />
        </div>
      </div>

      {/* List */}
      <div className="divide-y divide-border/50 rounded-xl border border-border/60 overflow-hidden">
        {filtered.map((r) => {
          const open = openLogsId === r.id
          const logs = logsById[r.id]
          return (
            <div key={r.id} className={`relative ${r.enrolled ? 'bg-primary/[0.045]' : ''}`}>
              {r.enrolled && (
                <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-primary" />
              )}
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
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{r.businessName}</span>
                    {!r.hasContext && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            aria-label={words.dot}
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                          />
                        </TooltipTrigger>
                        <TooltipContent>{words.dot}</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon"
                        variant="ghost"
                        className={`h-8 w-8 transition-colors hover:bg-muted/60 ${
                          open ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'
                        }`}
                        onClick={() => toggleLogs(r.id)}
                      >
                        <Terminal className="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{open ? 'Hide run logs' : 'View run logs'}</TooltipContent>
                  </Tooltip>

                  {!needsAnalytics && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon"
                        variant="ghost"
                        className={`h-8 w-8 transition-colors hover:bg-muted/60 ${
                          r.hasContext
                            ? 'text-muted-foreground hover:text-foreground'
                            : 'text-amber-500 hover:text-amber-400'
                        }`}
                        onClick={() => setCtxClient({ id: r.id, businessName: r.businessName })}
                      >
                        {r.hasContext ? (
                          <FileText className="h-4 w-4" />
                        ) : (
                          <Plus className="h-4 w-4" />
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{r.hasContext ? 'Edit AI context' : 'Add AI context'}</TooltipContent>
                  </Tooltip>
                  )}

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-30"
                        disabled={!r.hasContext || startingId !== null || !!r.runningSince}
                        onClick={() => runNow(r.id, r.businessName)}
                      >
                        {startingId === r.id || r.runningSince ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Play className="h-4 w-4" />
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {r.runningSince
                        ? `Running since ${new Date(r.runningSince).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. This list updates when it's done.`
                        : startingId === r.id
                          ? 'Starting…'
                          : r.hasContext
                          ? words.run
                          : words.runBlocked}
                    </TooltipContent>
                  </Tooltip>

                  {perClientChannel === 'whatsapp' && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon"
                          variant="ghost"
                          className={`h-8 w-8 transition-colors disabled:opacity-40 ${
                            !r.hasWhatsapp
                              ? 'text-muted-foreground'
                              : r.whatsappDigest
                                ? 'bg-emerald-500/20 text-emerald-500 hover:bg-emerald-500/30'
                                : 'text-emerald-500/70 hover:bg-emerald-500/10 hover:text-emerald-500'
                          }`}
                          disabled={!r.hasWhatsapp}
                          onClick={() => toggleWhatsapp(r.id, !r.whatsappDigest)}
                        >
                          {!r.hasWhatsapp ? (
                            <MessageCircleOff className="h-4 w-4" />
                          ) : (
                            <MessageCircle className="h-4 w-4" />
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[260px]">
                        {!r.hasWhatsapp ? (
                          "No WhatsApp group linked to this client’s project"
                        ) : r.whatsappDigest ? (
                          <>
                            Sending new leads to <b>{r.whatsappGroupName}</b> — click to turn off
                          </>
                        ) : (
                          <>
                            Click to send new leads to WhatsApp: <b>{r.whatsappGroupName}</b>
                          </>
                        )}
                      </TooltipContent>
                    </Tooltip>
                  )}

                  {perClientChannel === 'discord' && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon"
                          variant="ghost"
                          className={`h-8 w-8 transition-colors disabled:opacity-40 ${
                            !digestChannel
                              ? 'text-muted-foreground'
                              : r.discordDigest
                                ? 'bg-indigo-500/20 text-indigo-500 hover:bg-indigo-500/30'
                                : 'text-indigo-500/70 hover:bg-indigo-500/10 hover:text-indigo-500'
                          }`}
                          disabled={!digestChannel}
                          onClick={() => toggleDiscord(r.id, !r.discordDigest)}
                        >
                          {!digestChannel ? (
                            <BellOff className="h-4 w-4" />
                          ) : (
                            <Bell className="h-4 w-4" />
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[280px]">
                        {!digestChannel ? (
                          'No Discord channel configured for this automation'
                        ) : r.discordDigest ? (
                          <>
                            Posting this client’s run summary to Discord <b>#{digestChannel}</b> — click to turn off
                          </>
                        ) : (
                          <>
                            Click to post this client’s run summary to Discord: <b>#{digestChannel}</b>
                          </>
                        )}
                      </TooltipContent>
                    </Tooltip>
                  )}

                  {automationKey === PHOTO_AUTOMATION_KEY && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground hover:text-foreground"
                          onClick={() => setPhotoFor({ id: r.id, name: r.businessName })}
                          aria-label="Photo settings"
                        >
                          <Settings2 className="h-4 w-4" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Photo settings: locations, folder, WordPress, auto-publish</TooltipContent>
                    </Tooltip>
                  )}

                  {automationKey === BLOG_AUTOMATION_KEY && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground hover:text-foreground"
                          onClick={() => setBlogFor({ id: r.id, name: r.businessName })}
                          aria-label="Blog settings"
                        >
                          <Settings2 className="h-4 w-4" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Blog settings: cadence, channels, WordPress, topics</TooltipContent>
                    </Tooltip>
                  )}

                  <div className="mx-1 h-5 w-px bg-border/60" />

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="inline-flex">
                        <Switch
                          checked={r.enrolled}
                          disabled={!r.hasContext}
                          onCheckedChange={(v) => toggle(r.id, v)}
                        />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {!r.hasContext
                        ? words.enroll
                        : r.enrolled
                          ? 'Enrolled — runs on schedule'
                          : 'Enroll in this automation'}
                    </TooltipContent>
                  </Tooltip>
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

      {/* Cancelled clients — excluded from the automation, shown separately. */}
      {cancelledRows.length > 0 && (
        <div className="mt-5">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
            Cancelled — excluded from runs ({cancelledRows.length})
          </div>
          <p className="mb-2 text-[11px] text-muted-foreground">
            Enrolled but now cancelled, so the automation skips them. Reactivate the client in
            Client Management to include them again.
          </p>
          <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-rose-500/25 opacity-75">
            {cancelledRows.map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-500/12 text-[11px] font-semibold text-rose-600 ring-1 ring-inset ring-rose-500/25 dark:text-rose-400">
                  {initials(r.businessName)}
                </div>
                <div className="min-w-0 flex-1">
                  <span className="truncate text-[13px] font-medium">{r.businessName}</span>
                </div>
                <span className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide bg-rose-500/15 text-rose-600 ring-1 ring-inset ring-rose-500/30 dark:text-rose-400">
                  Cancelled
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <ClientBrainSheet
        open={ctxClient !== null}
        clientId={ctxClient?.id ?? null}
        businessName={ctxClient?.businessName ?? ''}
        onOpenChange={(o) => !o && setCtxClient(null)}
        onSaved={load}
      />

      {photoFor && (
        <PhotoSettingsSheet
          key={photoFor.id}
          clientAccountId={photoFor.id}
          clientName={photoFor.name}
          open
          onOpenChange={(o) => !o && setPhotoFor(null)}
        />
      )}

      {blogFor && (
        <BlogSettingsSheet
          key={blogFor.id}
          clientAccountId={blogFor.id}
          clientName={blogFor.name}
          open
          onOpenChange={(o) => !o && setBlogFor(null)}
        />
      )}
    </div>
    </TooltipProvider>
  )
}
