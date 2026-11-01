'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Loader2 } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { listHighlightReview, type HighlightReviewRow } from '@/actions/highlights'

type Data = Awaited<ReturnType<typeof listHighlightReview>>
type Status = HighlightReviewRow['status']

const LABEL: Record<Status, string> = {
  NONE: 'Not drafted',
  DRAFTING: 'Drafting',
  READY: 'Ready to review',
  FAILED: 'Failed',
  APPROVED: 'Approved',
}
const CHIP: Record<Status, string> = {
  NONE: 'bg-muted text-muted-foreground ring-border/60',
  DRAFTING: 'bg-sky-500/12 text-sky-600 ring-sky-500/25 dark:text-sky-300',
  READY: 'bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:text-amber-300',
  FAILED: 'bg-destructive/15 text-destructive ring-destructive/30',
  APPROVED: 'bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300',
}
// Work first: what needs the team, then what's done.
const ORDER: Status[] = ['READY', 'FAILED', 'DRAFTING', 'NONE', 'APPROVED']

/** Automations → Monthly highlights → Review: every enrolled client's month. */
export function HighlightsReviewPanel() {
  const [month, setMonth] = useState<string | undefined>(undefined)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    listHighlightReview(month)
      .then((d) => {
        if (!cancelled) {
          setData(d)
          setError(false)
        }
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [month])

  if (error) return <p className="text-sm text-muted-foreground">The review list couldn&apos;t be loaded.</p>
  if (!data) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />

  const rows = [...data.rows].sort(
    (a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.businessName.localeCompare(b.businessName),
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 text-xs">
          {ORDER.map((s) => (
            <span key={s} className={`rounded-full px-2.5 py-1 font-medium ring-1 ring-inset ${CHIP[s]}`}>
              {LABEL[s]} <span className="tabular-nums opacity-70">{data.counts[s]}</span>
            </span>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Month</span>
          <select
            value={data.month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-8 rounded-lg border border-border/60 bg-background px-2 text-sm dark:bg-card/40"
          >
            {data.months.map((m) => (
              <option key={m.month} value={m.month}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-border/60 px-4 py-10 text-center text-sm text-muted-foreground">
          No clients are enrolled yet. Turn clients on in the Clients tab.
        </p>
      ) : (
        <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60">
          {rows.map((r) => (
            <div key={r.clientAccountId} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.businessName}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${CHIP[r.status]}`}>
                {LABEL[r.status]}
              </span>
              <span className="w-36 text-right text-xs text-muted-foreground">
                {r.status === 'APPROVED' && r.approvedAt
                  ? `approved ${formatDistanceToNow(new Date(r.approvedAt), { addSuffix: true })}`
                  : r.draftedAt
                    ? `drafted ${formatDistanceToNow(new Date(r.draftedAt), { addSuffix: true })}`
                    : ''}
              </span>
              {r.projectId ? (
                <Link
                  href={`/projects/${r.projectId}?tab=analytics&month=${data.month}`}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-primary hover:bg-primary/10"
                >
                  {r.status === 'READY' ? 'Review' : 'Open'}
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                </Link>
              ) : (
                <span className="text-xs text-muted-foreground" title="This client has no linked project">
                  No project
                </span>
              )}
              {r.status === 'FAILED' && r.error && (
                <p className="basis-full text-xs text-destructive">{r.error}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
