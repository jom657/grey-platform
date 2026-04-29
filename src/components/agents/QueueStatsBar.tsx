import type { QueueStats } from '@/actions/agents/queue'

interface Props {
  stats: QueueStats
}

function StatCell({ label, waiting, active, failed }: { label: string; waiting: number; active: number; failed: number }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-5 py-4 space-y-3">
      <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium">{label}</p>
      <div className="flex gap-5">
        <div className="space-y-0.5">
          <div className="text-xl font-semibold tabular-nums text-white/80">{waiting}</div>
          <div className="text-[10px] uppercase tracking-wider text-white/30">waiting</div>
        </div>
        <div className="space-y-0.5">
          <div className="text-xl font-semibold tabular-nums text-sky-400">{active}</div>
          <div className="text-[10px] uppercase tracking-wider text-white/30">active</div>
        </div>
        <div className="space-y-0.5">
          <div className="text-xl font-semibold tabular-nums text-red-400">{failed}</div>
          <div className="text-[10px] uppercase tracking-wider text-white/30">failed</div>
        </div>
      </div>
    </div>
  )
}

export function QueueStatsBar({ stats }: Props) {
  return (
    <div className="grid grid-cols-3 gap-4">
      <StatCell label="Skill Runs" {...stats.skillRun} />
      <StatCell label="Doc Ingestion" {...stats.docIngestion} />
      <StatCell label="Memory" {...stats.memory} />
    </div>
  )
}
