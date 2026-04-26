import type { QueueStats } from '@/actions/agents/queue'

interface Props {
  stats: QueueStats
}

function StatCell({ label, waiting, active, failed }: { label: string; waiting: number; active: number; failed: number }) {
  return (
    <div className="border rounded-lg px-4 py-3 space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="flex gap-3 text-sm">
        <span className="tabular-nums">{waiting} <span className="text-muted-foreground text-xs">waiting</span></span>
        <span className="tabular-nums text-blue-600 dark:text-blue-400">{active} <span className="text-muted-foreground text-xs">active</span></span>
        <span className="tabular-nums text-red-600 dark:text-red-400">{failed} <span className="text-muted-foreground text-xs">failed</span></span>
      </div>
    </div>
  )
}

export function QueueStatsBar({ stats }: Props) {
  return (
    <div className="grid grid-cols-3 gap-3">
      <StatCell label="Skill Runs" {...stats.skillRun} />
      <StatCell label="Doc Ingestion" {...stats.docIngestion} />
      <StatCell label="Memory" {...stats.memory} />
    </div>
  )
}
