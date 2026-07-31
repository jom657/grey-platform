'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Plus, Trash2, Clock, Loader2 } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import {
  createScheduledSkill,
  toggleScheduledSkill,
  deleteScheduledSkill,
} from '@/actions/agents/scheduled-skills'
import type { SkillVariable } from '@/actions/agents/skills'

interface ScheduleRow {
  id: string
  name: string
  cronExpr: string
  enabled: boolean
  lastRunAt: Date | string | null
  lastRunOk: boolean | null
  lastRunError: string | null
  nextRunAt: Date | string
  client: { id: string; name: string } | null
}

interface ClientOption {
  id: string
  name: string
}

interface Props {
  skillId: string
  schema: SkillVariable[]
  schedules: ScheduleRow[]
  clients: ClientOption[]
  // Saved Test Run inputs are also offered as the seed for a new schedule.
  savedSampleInput?: Record<string, unknown>
}

const CRON_PRESETS: Array<{ label: string; expr: string }> = [
  { label: 'Every minute (testing)', expr: '* * * * *' },
  { label: 'Every hour', expr: '0 * * * *' },
  { label: 'Daily 9am', expr: '0 9 * * *' },
  { label: 'Weekly Mon 9am', expr: '0 9 * * 1' },
  { label: 'Monthly 1st 9am', expr: '0 9 1 * *' },
]

export function SkillSchedulesPanel({
  skillId,
  schema,
  schedules,
  clients,
  savedSampleInput,
}: Props) {
  const router = useRouter()
  const [showAdd, setShowAdd] = useState(false)
  const [name, setName] = useState('')
  const [clientId, setClientId] = useState(clients[0]?.id ?? '')
  const [targetScope, setTargetScope] = useState<'SINGLE_CLIENT' | 'ALL_ACTIVE_CLIENTS'>(
    'SINGLE_CLIENT',
  )
  const [postDigest, setPostDigest] = useState(false)
  const [cronExpr, setCronExpr] = useState('0 9 * * 1')
  const [submitting, setSubmitting] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const handleAdd = async () => {
    if (!name.trim()) return toast.error('Name required')
    if (targetScope === 'SINGLE_CLIENT' && !clientId) {
      return toast.error('Client required (cost attribution)')
    }
    if (!cronExpr.trim()) return toast.error('Cron expression required')

    setSubmitting(true)
    try {
      const res = await createScheduledSkill({
        name: name.trim(),
        skillId,
        clientId: targetScope === 'SINGLE_CLIENT' ? clientId : undefined,
        targetScope,
        postDigest,
        digestChannel: postDigest ? 'forum-mentions' : undefined,
        cronExpr: cronExpr.trim(),
        input: savedSampleInput,
      })
      if ('error' in res) {
        toast.error(res.error as string)
        return
      }
      toast.success('Schedule created')
      setName('')
      setShowAdd(false)
      router.refresh()
    } finally {
      setSubmitting(false)
    }
  }

  const handleToggle = async (id: string, enabled: boolean) => {
    setBusyId(id)
    try {
      await toggleScheduledSkill(id, enabled)
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Toggle failed')
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this schedule?')) return
    setBusyId(id)
    try {
      await deleteScheduledSkill(id)
      toast.success('Schedule removed')
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Card className="!py-0 overflow-hidden">
      <div className="p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="text-sm font-semibold tracking-tight">Schedules</h3>
            <p className="text-[12px] text-muted-foreground mt-0.5">
              Run this skill automatically on a recurring schedule. Uses the saved
              sample input as the payload for every run.
            </p>
          </div>
          {!showAdd && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowAdd(true)}
              className="gap-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Add schedule
            </Button>
          )}
        </div>

        {showAdd && (
          <div className="rounded-lg border border-border/60 bg-muted/20 p-4 space-y-3">
            {schema.length > 0 && !savedSampleInput && (
              <p className="text-[11px] rounded-md border border-amber-500/30 bg-amber-500/[0.06] px-2.5 py-1.5 text-amber-500">
                No sample input saved. Scheduled runs will use empty inputs — save
                a sample in the Test Run panel above first.
              </p>
            )}

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="sched-name" className="text-xs">Name</Label>
                <Input
                  id="sched-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Weekly SEO report"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sched-scope" className="text-xs">Target</Label>
                <select
                  id="sched-scope"
                  value={targetScope}
                  onChange={(e) =>
                    setTargetScope(e.target.value as 'SINGLE_CLIENT' | 'ALL_ACTIVE_CLIENTS')
                  }
                  className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="SINGLE_CLIENT">Single client</option>
                  <option value="ALL_ACTIVE_CLIENTS">All active clients (fan-out)</option>
                </select>
              </div>
            </div>

            {targetScope === 'SINGLE_CLIENT' ? (
              <div className="space-y-1.5">
                <Label htmlFor="sched-client" className="text-xs">Client (cost attribution)</Label>
                <select
                  id="sched-client"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {clients.length === 0 && <option value="">No clients available</option>}
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex items-center justify-between rounded-md border border-border/60 bg-muted/20 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium">Post daily Discord digest</p>
                  <p className="text-[11px] text-muted-foreground">
                    One summary of all client runs to the forum-mentions channel.
                  </p>
                </div>
                <Switch checked={postDigest} onCheckedChange={setPostDigest} />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="sched-cron" className="text-xs">
                Cron expression
              </Label>
              <Input
                id="sched-cron"
                value={cronExpr}
                onChange={(e) => setCronExpr(e.target.value)}
                placeholder="0 9 * * 1"
                className="h-8 text-xs font-mono"
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {CRON_PRESETS.map((p) => (
                  <button
                    key={p.expr}
                    type="button"
                    onClick={() => setCronExpr(p.expr)}
                    className="text-[11px] px-2 py-0.5 rounded-md border border-border/60 hover:bg-muted/60 transition-colors"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Format: <code className="bg-muted px-1 rounded">min hour day month weekday</code>
              </p>
            </div>

            <div className="flex justify-end gap-1.5">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowAdd(false)}
                className="h-7 text-xs"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleAdd}
                disabled={submitting}
                className="h-7 text-xs"
              >
                {submitting ? 'Creating…' : 'Create schedule'}
              </Button>
            </div>
          </div>
        )}

        {schedules.length === 0 ? (
          !showAdd && (
            <p className="text-xs text-muted-foreground text-center py-4">
              No schedules yet.
            </p>
          )
        ) : (
          <ul className="divide-y divide-border/50 -mx-1">
            {schedules.map((s) => (
              <li key={s.id} className="px-1 py-3 flex items-start gap-3">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shrink-0 mt-0.5">
                  <Clock className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium text-sm truncate">{s.name}</p>
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {s.cronExpr}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px]">
                      {s.client ? s.client.name : 'All active clients'}
                    </Badge>
                    {s.lastRunOk === false && (
                      <Badge
                        variant="secondary"
                        className="text-[10px] bg-destructive/15 text-destructive ring-1 ring-inset ring-destructive/30"
                      >
                        last run failed
                      </Badge>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {s.enabled ? (
                      <>
                        Next run{' '}
                        {formatDistanceToNow(new Date(s.nextRunAt), { addSuffix: true })}
                      </>
                    ) : (
                      'Paused'
                    )}
                    {s.lastRunAt && (
                      <>
                        {' '}· last ran{' '}
                        {formatDistanceToNow(new Date(s.lastRunAt), { addSuffix: true })}
                      </>
                    )}
                  </p>
                  {s.lastRunError && (
                    <p className="text-[11px] text-destructive truncate">
                      {s.lastRunError}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {busyId === s.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                  ) : (
                    <Switch
                      checked={s.enabled}
                      onCheckedChange={(v) => handleToggle(s.id, v)}
                    />
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-destructive"
                    onClick={() => handleDelete(s.id)}
                    disabled={busyId === s.id}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}
