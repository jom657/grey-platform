'use client'

import { useEffect, useState, useCallback } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { RefreshCw, XCircle, RotateCcw } from 'lucide-react'
import { cancelSkillRun, retrySkillRun } from '@/actions/agents/queue'
import { formatCostCents } from '@/lib/agents/cost-calculator'

type RunStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'TIMEOUT'

interface SkillRunRow {
  id: string
  skillName: string
  status: RunStatus
  queuedAt: Date | string
  startedAt: Date | string | null
  completedAt: Date | string | null
  durationMs: number | null
  tokensUsed: number | null
  costCents: number | null
  error: string | null
  skill: { displayName: string } | null
  agent: { name: string; avatarEmoji: string | null } | null
  client: { name: string } | null
}

const STATUS_STYLES: Record<RunStatus, string> = {
  QUEUED: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  RUNNING: 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300',
  COMPLETED: 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300',
  FAILED: 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300',
  CANCELLED: 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300',
  TIMEOUT: 'bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300',
}

function formatDuration(ms: number | null): string {
  if (ms === null) return '—'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function formatTime(val: Date | string | null): string {
  if (!val) return '—'
  return new Date(val).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

interface Props {
  initialRuns: SkillRunRow[]
}

export function TaskQueueTable({ initialRuns }: Props) {
  const [runs, setRuns] = useState<SkillRunRow[]>(initialRuns)
  const [loading, setLoading] = useState<Record<string, boolean>>({})
  const [live, setLive] = useState(true)

  useEffect(() => {
    if (!live) return
    const es = new EventSource('/api/agents/queue/events')
    es.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data)
        if (msg.type === 'snapshot') setRuns(msg.runs)
      } catch { /* ignore parse errors */ }
    }
    es.onerror = () => setLive(false)
    return () => es.close()
  }, [live])

  const withLoading = useCallback(async (id: string, fn: () => Promise<void>) => {
    setLoading((prev) => ({ ...prev, [id]: true }))
    try { await fn() } finally {
      setLoading((prev) => ({ ...prev, [id]: false }))
    }
  }, [])

  const handleCancel = (id: string) => withLoading(id, async () => {
    const result = await cancelSkillRun(id)
    if ('error' in result) toast.error(result.error)
    else toast.success('Job cancelled')
  })

  const handleRetry = (id: string) => withLoading(id, async () => {
    const result = await retrySkillRun(id)
    if ('error' in result) toast.error(result.error)
    else toast.success('Job re-queued')
  })

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span
            className={`w-2 h-2 rounded-full ${live ? 'bg-green-500 animate-pulse' : 'bg-gray-400'}`}
          />
          {live ? 'Live' : 'Disconnected'}
        </div>
        {!live && (
          <Button size="sm" variant="outline" onClick={() => setLive(true)}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reconnect
          </Button>
        )}
      </div>

      <div className="border rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="text-left px-4 py-2 font-medium">Skill</th>
              <th className="text-left px-4 py-2 font-medium">Agent / Client</th>
              <th className="text-left px-4 py-2 font-medium">Status</th>
              <th className="text-left px-4 py-2 font-medium">Queued</th>
              <th className="text-right px-4 py-2 font-medium">Duration</th>
              <th className="text-right px-4 py-2 font-medium">Cost</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {runs.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                  No skill runs yet.
                </td>
              </tr>
            )}
            {runs.map((run) => (
              <tr key={run.id} className="hover:bg-muted/30">
                <td className="px-4 py-2.5">
                  <div className="font-medium">{run.skill?.displayName ?? run.skillName}</div>
                  {run.error && (
                    <div className="text-xs text-destructive mt-0.5 max-w-xs truncate" title={run.error}>
                      {run.error}
                    </div>
                  )}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {run.agent ? (
                    <span>{run.agent.avatarEmoji} {run.agent.name}</span>
                  ) : (
                    <span className="text-xs">manual</span>
                  )}
                  {run.client && (
                    <div className="text-xs">{run.client.name}</div>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  <span className={`text-xs px-2 py-0.5 rounded font-medium ${STATUS_STYLES[run.status]}`}>
                    {run.status}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-muted-foreground text-xs tabular-nums">
                  {formatTime(run.queuedAt)}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums text-xs text-muted-foreground">
                  {formatDuration(run.durationMs)}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums text-xs text-muted-foreground">
                  {run.costCents != null ? formatCostCents(run.costCents) : '—'}
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex gap-1 justify-end">
                    {(run.status === 'QUEUED' || run.status === 'RUNNING') && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-destructive hover:text-destructive"
                        disabled={loading[run.id]}
                        onClick={() => handleCancel(run.id)}
                        title="Cancel"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                      </Button>
                    )}
                    {(run.status === 'FAILED' || run.status === 'CANCELLED' || run.status === 'TIMEOUT') && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        disabled={loading[run.id]}
                        onClick={() => handleRetry(run.id)}
                        title="Retry"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
