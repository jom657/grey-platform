'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { Switch } from '@/components/ui/switch'
import { Card } from '@/components/ui/card'
import { toggleAutomation } from '@/actions/automations'
import { formatDistanceToNow } from 'date-fns'

type Row = {
  id: string
  key: string
  name: string
  description: string | null
  enabled: boolean
  nextRunAt: Date | null
  lastRunAt: Date | null
  newToday: number
}

export function AutomationsHub({ automations }: { automations: Row[] }) {
  const router = useRouter()
  const [pending, start] = useTransition()

  const onToggle = (id: string, enabled: boolean) =>
    start(async () => {
      await toggleAutomation(id, enabled)
      router.refresh()
    })

  if (automations.length === 0) {
    return <p className="text-sm text-muted-foreground">No automations yet.</p>
  }

  return (
    <div className="space-y-3">
      {automations.map((a) => (
        <Card key={a.id} className="!py-0 overflow-hidden">
          <div className="flex items-center gap-4 p-4">
            <Link href={`/automations/${a.key}`} className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm truncate">{a.name}</span>
                <span
                  className={`h-2 w-2 rounded-full ${a.enabled ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`}
                />
              </div>
              {a.description && (
                <p className="text-[12px] text-muted-foreground truncate">{a.description}</p>
              )}
              <p className="text-[11px] text-muted-foreground mt-1">
                {a.lastRunAt
                  ? `Last run ${formatDistanceToNow(new Date(a.lastRunAt), { addSuffix: true })}`
                  : 'Never run'}
                {a.enabled && a.nextRunAt
                  ? ` · next ${formatDistanceToNow(new Date(a.nextRunAt), { addSuffix: true })}`
                  : ''}
                {a.newToday > 0 ? ` · ${a.newToday} new today` : ''}
              </p>
            </Link>
            <Switch checked={a.enabled} disabled={pending} onCheckedChange={(v) => onToggle(a.id, v)} />
          </div>
        </Card>
      ))}
    </div>
  )
}
