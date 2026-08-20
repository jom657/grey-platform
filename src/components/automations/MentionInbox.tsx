'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { Search, Inbox, ChevronRight, ChevronLeft, Users2, List, MessageCircle, Loader2 } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { toast } from 'sonner'
import { MentionCard, PLATFORM_META } from './MentionCard'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import {
  listMentionsPage,
  getMentionCounts,
  listMentionClientBreakdown,
  getClientWhatsappSendState,
  sendClientMentionsToWhatsapp,
} from '@/actions/automations'

type Mention = Awaited<ReturnType<typeof listMentionsPage>>['rows'][number]
type Breakdown = Awaited<ReturnType<typeof listMentionClientBreakdown>>[number]
type Counts = { NEW: number; ENGAGED: number; DISMISSED: number }

const STATUSES = [
  { key: 'NEW', label: 'New' },
  { key: 'ENGAGED', label: 'Engaged' },
  { key: 'DISMISSED', label: 'Dismissed' },
] as const
type Status = (typeof STATUSES)[number]['key']

const PLATFORMS = [
  { key: 'all', label: 'All sources' },
  { key: 'REDDIT', label: 'Reddit' },
  { key: 'FACEBOOK_GROUP', label: 'Facebook' },
] as const
type Platform = (typeof PLATFORMS)[number]['key']

const PAGE_SIZE = 20

function initials(name: string) {
  const parts = name.replace(/[^a-zA-Z0-9 ]/g, ' ').trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

export function MentionInbox({ automationId }: { automationId: string }) {
  const [view, setView] = useState<'clients' | 'threads'>('clients')
  const [status, setStatus] = useState<Status>('NEW')
  const [platform, setPlatform] = useState<Platform>('all')
  const [selectedClient, setSelectedClient] = useState<{ id: string; businessName: string } | null>(
    null,
  )
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [page, setPage] = useState(0)

  const [counts, setCounts] = useState<Counts>({ NEW: 0, ENGAGED: 0, DISMISSED: 0 })
  const [breakdown, setBreakdown] = useState<Breakdown[]>([])
  const [rows, setRows] = useState<Mention[]>([])
  const [total, setTotal] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [pending, start] = useTransition()
  const [waState, setWaState] = useState<{
    hasWhatsapp: boolean
    groupName: string | null
    unsentCount: number
  } | null>(null)
  const [sendingWa, setSendingWa] = useState(false)

  const platformArg = platform === 'all' ? undefined : platform
  const reload = () => setReloadKey((k) => k + 1)

  // Load the drilled client's WhatsApp send-state (group + unsent count) to
  // drive the bulk-send button. Async .then keeps it out of the effect body.
  useEffect(() => {
    if (!selectedClient) return
    let cancelled = false
    getClientWhatsappSendState(selectedClient.id).then((s) => {
      if (!cancelled) setWaState(s)
    })
    return () => {
      cancelled = true
    }
  }, [selectedClient, reloadKey])

  const bulkSendWhatsapp = async () => {
    if (!selectedClient) return
    setSendingWa(true)
    try {
      const res = await sendClientMentionsToWhatsapp(selectedClient.id)
      toast[res.ok ? 'success' : 'error'](res.message)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Send failed')
    } finally {
      setSendingWa(false)
      reload()
    }
  }

  // Debounce the search box → server search in threads view. New search resets
  // to the first page (setState in an async timer callback, not an effect body).
  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(query.trim())
      setPage(0)
    }, 250)
    return () => clearTimeout(t)
  }, [query])

  // Filter changes reset pagination via the handlers below (not a reactive
  // effect) to avoid cascading setState-in-effect renders.
  const changeStatus = (s: Status) => {
    setStatus(s)
    setPage(0)
  }
  const changePlatform = (p: Platform) => {
    setPlatform(p)
    setPage(0)
  }
  const showClients = () => {
    setView('clients')
    setSelectedClient(null)
    setWaState(null)
    setPage(0)
  }
  const showAllThreads = () => {
    setView('threads')
    setSelectedClient(null)
    setWaState(null)
    setPage(0)
  }

  // Single loader — branches on view. Counts always refresh for the segmented control.
  useEffect(() => {
    let cancelled = false
    start(async () => {
      const countsP = getMentionCounts(automationId, {
        platform: platformArg,
        clientAccountId: selectedClient?.id,
      })
      if (view === 'clients') {
        const [bd, c] = await Promise.all([
          listMentionClientBreakdown(automationId, { platform: platformArg }),
          countsP,
        ])
        if (cancelled) return
        setBreakdown(bd)
        setCounts(c)
      } else {
        const [pg, c] = await Promise.all([
          listMentionsPage(automationId, {
            status,
            platform: platformArg,
            clientAccountId: selectedClient?.id,
            search: debounced,
            skip: page * PAGE_SIZE,
            take: PAGE_SIZE,
          }),
          countsP,
        ])
        if (cancelled) return
        setRows(pg.rows)
        setTotal(pg.total)
        setCounts(c)
      }
      if (!cancelled) setLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [automationId, view, status, platformArg, selectedClient, debounced, page, reloadKey])

  const drillInto = (c: { id: string; businessName: string }) => {
    setSelectedClient(c)
    setView('threads')
    setQuery('')
    setPage(0)
  }

  const filteredBreakdown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return breakdown
    return breakdown.filter((b) => b.businessName.toLowerCase().includes(q))
  }, [breakdown, query])

  const anyFilter = platform !== 'all' || query.trim() !== ''
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="sticky top-0 z-10 -mx-1 space-y-3 bg-background/80 px-1 pb-3 pt-1 backdrop-blur-sm">
        {/* Row 1 — status segmented control + search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg bg-muted/40 p-1 ring-1 ring-inset ring-border/50">
            {STATUSES.map((s) => {
              const active = status === s.key
              return (
                <button
                  key={s.key}
                  onClick={() => changeStatus(s.key)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? 'bg-card text-foreground shadow-sm ring-1 ring-inset ring-border/60'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {s.label}
                  <span
                    className={`rounded-full px-1.5 text-[10px] tabular-nums ${
                      active
                        ? 'bg-primary/15 text-primary'
                        : 'bg-muted-foreground/10 text-muted-foreground'
                    }`}
                  >
                    {counts[s.key]}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={view === 'clients' ? 'Search clients…' : 'Search threads…'}
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>

        {/* Row 2 — platform chips + view toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex gap-1">
            {PLATFORMS.map((p) => {
              const active = platform === p.key
              const meta = p.key !== 'all' ? PLATFORM_META[p.key] : null
              return (
                <button
                  key={p.key}
                  onClick={() => changePlatform(p.key)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset transition-colors ${
                    active
                      ? 'bg-primary/12 text-primary ring-primary/30'
                      : 'text-muted-foreground ring-border/60 hover:bg-muted/40'
                  }`}
                >
                  {meta && (
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
                  )}
                  {p.label}
                </button>
              )
            })}
          </div>

          <div className="ml-auto inline-flex rounded-lg bg-muted/40 p-1 ring-1 ring-inset ring-border/50">
            <button
              onClick={showClients}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-all ${
                view === 'clients'
                  ? 'bg-card text-foreground shadow-sm ring-1 ring-inset ring-border/60'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Users2 className="h-3.5 w-3.5" /> By client
            </button>
            <button
              onClick={showAllThreads}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-all ${
                view === 'threads' && !selectedClient
                  ? 'bg-card text-foreground shadow-sm ring-1 ring-inset ring-border/60'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <List className="h-3.5 w-3.5" /> All threads
            </button>
          </div>
        </div>
      </div>

      {/* Drilled-client breadcrumb + bulk WhatsApp send */}
      {view === 'threads' && selectedClient && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            onClick={showClients}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> All clients
            <span className="text-border">/</span>
            <span className="font-medium text-foreground">{selectedClient.businessName}</span>
          </button>

          {waState?.hasWhatsapp && waState.unsentCount > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={sendingWa}
              onClick={bulkSendWhatsapp}
              title={
                waState.groupName
                  ? `Send the ${waState.unsentCount} unsent thread(s) to ${waState.groupName}`
                  : 'Send unsent threads to WhatsApp'
              }
              className="h-8 gap-1.5 text-xs text-emerald-600 ring-emerald-500/30 hover:bg-emerald-500/10 dark:text-emerald-500"
            >
              {sendingWa ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <MessageCircle className="h-3.5 w-3.5" />
              )}
              Send {waState.unsentCount} to WhatsApp
            </Button>
          )}
        </div>
      )}

      {/* ─────────────── CLIENTS (grouped) VIEW ─────────────── */}
      {view === 'clients' &&
        (!loaded && pending ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 w-full rounded-xl" />
            ))}
          </div>
        ) : filteredBreakdown.length === 0 ? (
          <EmptyState
            title={anyFilter ? 'No clients match' : 'No results yet'}
            hint={
              anyFilter
                ? 'Try clearing the search or platform filter.'
                : 'Client rollups appear here after the first scan finds threads.'
            }
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-border/60">
            <div className="flex items-center justify-between border-b border-border/50 bg-muted/20 px-4 py-2 text-[11px] uppercase tracking-wide text-muted-foreground">
              <span>{filteredBreakdown.length} clients with results</span>
              <span className="hidden sm:inline">New · Engaged · Dismissed</span>
            </div>
            <div className="divide-y divide-border/50">
              {filteredBreakdown.map((b) => (
                <button
                  key={b.id}
                  onClick={() => drillInto({ id: b.id, businessName: b.businessName })}
                  className="group flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/25 sm:px-4"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-[11px] font-semibold text-muted-foreground ring-1 ring-inset ring-border/60">
                    {initials(b.businessName)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{b.businessName}</div>
                    {b.lastFoundAt && (
                      <div className="text-[11px] text-muted-foreground">
                        last {formatDistanceToNow(new Date(b.lastFoundAt), { addSuffix: true })}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <CountPill n={b.NEW} tone="new" label="new" />
                    {b.ENGAGED > 0 && <CountPill n={b.ENGAGED} tone="engaged" label="eng" />}
                    {b.DISMISSED > 0 && <CountPill n={b.DISMISSED} tone="muted" label="dis" />}
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50 transition-colors group-hover:text-foreground" />
                </button>
              ))}
            </div>
          </div>
        ))}

      {/* ─────────────── THREADS (flat, paginated) VIEW ─────────────── */}
      {view === 'threads' &&
        (!loaded && pending ? (
          <div className="space-y-2.5">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[132px] w-full rounded-xl" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title={
              debounced
                ? 'No threads match'
                : `Nothing ${status.toLowerCase()}${selectedClient ? ` for ${selectedClient.businessName}` : ''}`
            }
            hint={
              debounced
                ? 'Try a different search term.'
                : status === 'NEW'
                  ? 'New recommendation threads land here after each scan.'
                  : `Threads you mark ${status.toLowerCase()} show up here.`
            }
          />
        ) : (
          <div className="space-y-3">
            <p className="px-1 text-[11px] uppercase tracking-wide text-muted-foreground">
              {total} {total === 1 ? 'thread' : 'threads'}
              {debounced && ` matching “${debounced}”`}
            </p>
            <div className="space-y-2.5">
              {rows.map((m, i) => (
                <div
                  key={m.id}
                  className="animate-in fade-in slide-in-from-bottom-1 duration-300"
                  style={{ animationDelay: `${Math.min(i, 8) * 25}ms`, animationFillMode: 'backwards' }}
                >
                  <MentionCard mention={m} onChange={reload} />
                </div>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    disabled={page === 0 || pending}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Prev
                  </Button>
                  <span className="px-1 text-[11px] tabular-nums text-muted-foreground">
                    {page + 1} / {totalPages}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    disabled={page + 1 >= totalPages || pending}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        ))}
    </div>
  )
}

function CountPill({ n, tone, label }: { n: number; tone: 'new' | 'engaged' | 'muted'; label: string }) {
  const cls =
    tone === 'new'
      ? 'bg-primary/12 text-primary ring-primary/25'
      : tone === 'engaged'
        ? 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25'
        : 'bg-muted/60 text-muted-foreground ring-border/60'
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ring-1 ring-inset ${cls}`}
    >
      {n}
      <span className="opacity-70">{label}</span>
    </span>
  )
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/60 py-16 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-muted/50 ring-1 ring-inset ring-border/60">
        <Inbox className="h-5 w-5 text-muted-foreground" />
      </div>
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 max-w-xs text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}
