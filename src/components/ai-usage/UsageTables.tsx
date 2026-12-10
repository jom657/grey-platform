// Shared table pieces for the portal usage card and the team usage page. Server-safe (no state).
// A cost column shows only when `showCost` is set and the row carries a costUsd (agency users'
// reports have none: the server removes it).
import Link from 'next/link'
import { formatCost, formatTokens } from '@/lib/ai-usage/format'

export type UsageRow = {
  key: string
  label: string
  /** Muted second line under the label. */
  detail?: string
  href?: string
  calls: number
  tokens: number
  cacheReads?: number
  costUsd?: number
}

const TH = 'px-3 py-2 text-right text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground'

export function UsageTable({
  title,
  firstColumn,
  rows,
  showCost,
  showCacheReads = false,
  empty = 'No usage yet this month.',
}: {
  title: string
  firstColumn: string
  rows: UsageRow[]
  showCost: boolean
  showCacheReads?: boolean
  empty?: string
}) {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold text-foreground">{title}</h3>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-border/60 px-3 py-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border/60">
          <table className="w-full min-w-[26rem] table-fixed text-sm">
            <thead>
              <tr className="border-b border-border/50 bg-muted/30">
                <th className="px-3 py-2 text-left text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                  {firstColumn}
                </th>
                <th className={`${TH} w-16`}>Calls</th>
                <th className={`${TH} w-24`}>Tokens</th>
                {showCacheReads && <th className={`${TH} w-24`}>Cache reads</th>}
                {showCost && <th className={`${TH} w-24`}>Cost</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="h-11 border-b border-border/30 last:border-0">
                  <td className="px-3">
                    {r.href ? (
                      <Link href={r.href} className="block truncate font-medium text-foreground hover:text-primary" title={r.label}>
                        {r.label}
                      </Link>
                    ) : (
                      <span className="block truncate font-medium text-foreground" title={r.label}>
                        {r.label}
                      </span>
                    )}
                    {r.detail && <span className="block truncate text-xs text-muted-foreground">{r.detail}</span>}
                  </td>
                  <td className="px-3 text-right tabular-nums text-muted-foreground">{r.calls}</td>
                  <td className="px-3 text-right tabular-nums text-foreground">{formatTokens(r.tokens)}</td>
                  {showCacheReads && (
                    <td className="px-3 text-right tabular-nums text-muted-foreground">{formatTokens(r.cacheReads ?? 0)}</td>
                  )}
                  {showCost && (
                    <td className="px-3 text-right tabular-nums text-muted-foreground">
                      {r.costUsd === undefined ? '' : formatCost(r.costUsd)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
