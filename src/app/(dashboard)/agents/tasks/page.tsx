import { getSkillRuns, getQueueStats } from '@/actions/agents/queue'
import { TaskQueueTable } from '@/components/agents/TaskQueueTable'
import { QueueStatsBar } from '@/components/agents/QueueStatsBar'
import { ListTodo, Sparkles } from 'lucide-react'

export const dynamic = 'force-dynamic'

export default async function TasksPage() {
  const [runs, stats] = await Promise.all([getSkillRuns({ limit: 50 }), getQueueStats()])

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
            <ListTodo className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>AI Agents · Live Queue</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              Task Queue
            </h1>
            <p className="text-sm text-muted-foreground inline-flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-60 animate-ping" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              Live view of skill run jobs · refreshes every 3 seconds
            </p>
          </div>
        </div>
      </div>

      <QueueStatsBar stats={stats} />

      <TaskQueueTable
        initialRuns={runs as unknown as Parameters<typeof TaskQueueTable>[0]['initialRuns']}
      />
    </div>
  )
}
