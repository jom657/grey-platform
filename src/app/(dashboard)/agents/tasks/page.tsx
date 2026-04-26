import { getSkillRuns, getQueueStats } from '@/actions/agents/queue'
import { TaskQueueTable } from '@/components/agents/TaskQueueTable'
import { QueueStatsBar } from '@/components/agents/QueueStatsBar'

export const dynamic = 'force-dynamic'

export default async function TasksPage() {
  const [runs, stats] = await Promise.all([getSkillRuns({ limit: 50 }), getQueueStats()])

  return (
    <div className="p-6 space-y-6 max-w-6xl">
      <div>
        <h1 className="text-2xl font-bold">Task Queue</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Live view of skill run jobs. Updates every 3 seconds.
        </p>
      </div>

      <QueueStatsBar stats={stats} />

      <TaskQueueTable
        initialRuns={runs as unknown as Parameters<typeof TaskQueueTable>[0]['initialRuns']}
      />
    </div>
  )
}
