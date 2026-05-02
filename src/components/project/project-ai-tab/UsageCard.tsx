import { Card } from '@/components/ui/card'
import { Activity } from 'lucide-react'
import { format } from 'date-fns'

interface Props {
  tokens: number
  costCents: number
  monthStart: Date
}

export function UsageCard({ tokens, costCents, monthStart }: Props) {
  const dollars = (costCents / 100).toFixed(2)
  return (
    <Card className="!py-0 overflow-hidden">
      <div className="p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-500 ring-1 ring-inset ring-emerald-500/20">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                Project usage · This month
              </p>
              <p className="text-[12px] text-muted-foreground/80">
                Since {format(monthStart, 'MMM d')} · billed to client
              </p>
            </div>
          </div>
          <div className="flex items-center gap-6">
            <div className="text-right">
              <p className="text-lg font-semibold tabular-nums">{tokens.toLocaleString()}</p>
              <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Tokens</p>
            </div>
            <div className="text-right">
              <p className="text-lg font-semibold tabular-nums">${dollars}</p>
              <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Cost</p>
            </div>
          </div>
        </div>
      </div>
    </Card>
  )
}
