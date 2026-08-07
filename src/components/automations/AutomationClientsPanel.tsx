'use client'

import { useEffect, useState, useTransition, useCallback } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Play, Loader2 } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import {
  listAutomationClients,
  setAutomationClientEnrollment,
  runAutomationClientNow,
} from '@/actions/automations'

type Row = { id: string; businessName: string; hasContext: boolean; enrolled: boolean }

export function AutomationClientsPanel({ automationId }: { automationId: string }) {
  const [rows, setRows] = useState<Row[]>([])
  const [runningId, setRunningId] = useState<string | null>(null)
  const [, start] = useTransition()

  const load = useCallback(() => {
    start(async () => setRows(await listAutomationClients(automationId)))
  }, [automationId])
  useEffect(() => {
    load()
  }, [load])

  const toggle = (clientAccountId: string, enabled: boolean) =>
    start(async () => {
      const res = await setAutomationClientEnrollment(automationId, clientAccountId, enabled)
      if (!res.ok) {
        toast.error('Failed')
        return
      }
      setRows((rs) => rs.map((r) => (r.id === clientAccountId ? { ...r, enrolled: enabled } : r)))
    })

  const runNow = async (clientAccountId: string, businessName: string) => {
    setRunningId(clientAccountId)
    try {
      const res = await runAutomationClientNow(automationId, clientAccountId)
      if (!res.ok) {
        toast.error(res.error ?? 'Run failed')
        return
      }
      toast.success(`${businessName}: ${res.summary}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Run failed')
    } finally {
      setRunningId(null)
    }
  }

  return (
    <div className="divide-y divide-border/50 rounded-lg border border-border/60">
      {rows.map((r) => (
        <div key={r.id} className="flex items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <span className="text-sm font-medium">{r.businessName}</span>
            {!r.hasContext && (
              <span className="ml-2 inline-flex items-center gap-1 text-[11px] text-amber-600">
                <AlertTriangle className="h-3 w-3" /> No AI context
              </span>
            )}
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1"
            disabled={!r.hasContext || runningId !== null}
            onClick={() => runNow(r.id, r.businessName)}
            title="Run this automation for this client now"
          >
            {runningId === r.id ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            Run
          </Button>
          <Switch
            checked={r.enrolled}
            disabled={!r.hasContext}
            onCheckedChange={(v) => toggle(r.id, v)}
          />
        </div>
      ))}
      {rows.length === 0 && (
        <p className="text-sm text-muted-foreground px-4 py-6 text-center">No active clients.</p>
      )}
    </div>
  )
}
