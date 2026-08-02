'use client'

import { useEffect, useState, useTransition, useCallback } from 'react'
import { MentionCard } from './MentionCard'
import { listMentions } from '@/actions/automations'

type Mention = Awaited<ReturnType<typeof listMentions>>[number]
const STATUSES = ['NEW', 'ENGAGED', 'DISMISSED'] as const

export function MentionInbox({ automationId }: { automationId: string }) {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('NEW')
  const [rows, setRows] = useState<Mention[]>([])
  const [pending, start] = useTransition()

  const load = useCallback(() => {
    start(async () => setRows(await listMentions(automationId, { status })))
  }, [automationId, status])

  useEffect(() => {
    load()
  }, [load])

  return (
    <div className="space-y-3">
      <div className="flex gap-1.5">
        {STATUSES.map((s) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            className={`text-xs px-3 py-1.5 rounded-md ring-1 ring-inset transition-colors ${
              status === s
                ? 'bg-primary/12 text-primary ring-primary/25'
                : 'ring-border/60 text-muted-foreground hover:bg-muted/40'
            }`}
          >
            {s === 'NEW' ? 'New' : s === 'ENGAGED' ? 'Engaged' : 'Dismissed'}
          </button>
        ))}
      </div>
      {pending && rows.length === 0 ? (
        <p className="text-sm text-muted-foreground py-6 text-center">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground py-6 text-center">Nothing here.</p>
      ) : (
        <div className="space-y-3">
          {rows.map((m) => (
            <MentionCard key={m.id} mention={m} onChange={load} />
          ))}
        </div>
      )}
    </div>
  )
}
