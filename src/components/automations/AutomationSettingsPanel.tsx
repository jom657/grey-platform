'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { updateAutomationSettings } from '@/actions/automations'

type Automation = {
  id: string
  cronExpr: string
  digestChannel: string | null
  skill: { displayName: string | null; name: string } | null
}

const PRESETS = [
  { label: 'Daily 2 AM PHT', expr: '0 18 * * *' },
  { label: 'Every hour', expr: '0 * * * *' },
  { label: 'Weekly Mon', expr: '0 18 * * 1' },
]

export function AutomationSettingsPanel({ automation }: { automation: Automation }) {
  const [cronExpr, setCronExpr] = useState(automation.cronExpr)
  const [digest, setDigest] = useState(automation.digestChannel ?? '')
  const [pending, start] = useTransition()

  const save = () =>
    start(async () => {
      const res = await updateAutomationSettings(automation.id, {
        cronExpr: cronExpr.trim(),
        digestChannel: digest.trim() || null,
      })
      toast[res.ok ? 'success' : 'error'](res.ok ? 'Saved' : (res.error ?? 'Failed'))
    })

  return (
    <div className="space-y-4 max-w-md">
      <div className="space-y-1.5">
        <Label className="text-xs">Runs skill</Label>
        <p className="text-sm text-muted-foreground">
          {automation.skill?.displayName ?? automation.skill?.name ?? '—'}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cron" className="text-xs">Schedule (cron)</Label>
        <Input
          id="cron"
          value={cronExpr}
          onChange={(e) => setCronExpr(e.target.value)}
          className="h-8 text-xs font-mono"
        />
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.expr}
              type="button"
              onClick={() => setCronExpr(p.expr)}
              className="text-[11px] px-2 py-0.5 rounded-md border border-border/60 hover:bg-muted/60"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="digest" className="text-xs">Digest channel (blank = no digest)</Label>
        <Input
          id="digest"
          value={digest}
          onChange={(e) => setDigest(e.target.value)}
          placeholder="forum-mentions"
          className="h-8 text-xs"
        />
      </div>
      <Button size="sm" onClick={save} disabled={pending}>
        {pending ? 'Saving…' : 'Save settings'}
      </Button>
    </div>
  )
}
