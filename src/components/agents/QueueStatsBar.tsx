import type { QueueStats } from '@/actions/agents/queue'
import { Loader2, Clock, AlertTriangle, Zap, BookOpen, Brain } from 'lucide-react'

interface Props {
  stats: QueueStats
}

interface CellProps {
  label: string
  waiting: number
  active: number
  failed: number
  icon: React.ElementType
  iconClass: string
  glow: string
}

function StatCell({ label, waiting, active, failed, icon: Icon, iconClass, glow }: CellProps) {
  const total = waiting + active + failed
  return (
    <div className="group relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:from-[oklch(0.17_0.05_248)] dark:via-[oklch(0.15_0.048_248)] dark:to-[oklch(0.135_0.046_248)] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)] transition-all duration-200 hover:-translate-y-0.5">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
      <span aria-hidden className={`pointer-events-none absolute -top-16 -right-16 h-40 w-40 rounded-full blur-3xl opacity-60 transition-opacity group-hover:opacity-90 ${glow}`} />
      <div className="relative px-5 py-4 space-y-4">
        {/* Header row */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className={`flex h-9 w-9 items-center justify-center rounded-xl ring-1 ring-inset ${iconClass}`}>
              <Icon className="h-[17px] w-[17px]" strokeWidth={2} />
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/90">{label}</p>
          </div>
          <p className="text-[11px] tabular-nums text-muted-foreground/70">
            {total} total
          </p>
        </div>

        {/* Stat row */}
        <div className="flex items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              <Clock className="h-3 w-3 text-muted-foreground/70" />
              <div className="text-[22px] font-bold tabular-nums tracking-tight text-foreground leading-none">{waiting}</div>
            </div>
            <div className="text-[10px] uppercase tracking-[0.1em] text-muted-foreground/80 font-semibold">waiting</div>
          </div>

          <div className="h-10 w-px bg-border/60" />

          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              <Loader2 className={`h-3 w-3 ${active > 0 ? 'text-primary animate-spin' : 'text-muted-foreground/70'}`} />
              <div className={`text-[22px] font-bold tabular-nums tracking-tight leading-none ${active > 0 ? 'text-primary' : 'text-foreground'}`}>{active}</div>
            </div>
            <div className="text-[10px] uppercase tracking-[0.1em] text-muted-foreground/80 font-semibold">active</div>
          </div>

          <div className="h-10 w-px bg-border/60" />

          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              <AlertTriangle className={`h-3 w-3 ${failed > 0 ? 'text-rose-500' : 'text-muted-foreground/70'}`} />
              <div className={`text-[22px] font-bold tabular-nums tracking-tight leading-none ${failed > 0 ? 'text-rose-500' : 'text-foreground'}`}>{failed}</div>
            </div>
            <div className="text-[10px] uppercase tracking-[0.1em] text-muted-foreground/80 font-semibold">failed</div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function QueueStatsBar({ stats }: Props) {
  const cells: CellProps[] = [
    {
      label: 'Skill Runs',
      ...stats.skillRun,
      icon: Zap,
      iconClass: 'text-primary bg-primary/12 ring-primary/20',
      glow: 'bg-primary/15',
    },
    {
      label: 'Doc Ingestion',
      ...stats.docIngestion,
      icon: BookOpen,
      iconClass: 'text-accent bg-accent/12 ring-accent/20',
      glow: 'bg-accent/15',
    },
    {
      label: 'Memory',
      ...stats.memory,
      icon: Brain,
      iconClass: 'text-amber-500 bg-amber-500/12 ring-amber-500/20',
      glow: 'bg-amber-500/15',
    },
  ]

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
      {cells.map((c) => (
        <StatCell key={c.label} {...c} />
      ))}
    </div>
  )
}
