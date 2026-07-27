'use client'

import { useEffect, useState } from 'react'
import { listClientAccounts } from '@/actions/clients'
import { runSkill } from '@/actions/agents/skills'
import type { SkillVariable } from '@/actions/agents/skills'

type ClientOpt = { id: string; name: string }

export function SkillLiveRunPanel({
  skillId,
  inputSchema,
}: {
  skillId: string
  inputSchema: SkillVariable[]
}) {
  const [clients, setClients] = useState<ClientOpt[]>([])
  const [clientId, setClientId] = useState('')
  const [values, setValues] = useState<Record<string, string>>({})
  const [log, setLog] = useState<string[]>([])
  const [result, setResult] = useState('')
  const [running, setRunning] = useState(false)

  useEffect(() => {
    listClientAccounts()
      .then((rows) => setClients(rows.map((r) => ({ id: r.id, name: r.businessName }))))
      .catch(() => setClients([]))
  }, [])

  const run = async () => {
    if (!clientId) return
    setRunning(true)
    setLog([])
    setResult('')
    const input: Record<string, unknown> = {}
    for (const f of inputSchema) input[f.name] = values[f.name] ?? ''
    const res = await runSkill({ skillId, clientAccountId: clientId, input })
    const runId = (res as { skillRunId: string }).skillRunId
    const es = new EventSource(`/api/agents/skills/runs/${runId}/events`)
    es.onmessage = (e) => {
      const frame = JSON.parse(e.data) as { type?: string; result?: string; message?: string }
      if (frame.type === 'done') {
        setResult(frame.result ?? '')
        es.close()
        setRunning(false)
      } else if (frame.type === 'error') {
        setResult(`Error: ${frame.message ?? 'failed'}`)
        es.close()
        setRunning(false)
      } else {
        setLog((l) => [...l, JSON.stringify(frame)])
      }
    }
    es.onerror = () => {
      es.close()
      setRunning(false)
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-border/60 p-4">
      <h3 className="text-sm font-semibold tracking-tight">Run (live)</h3>
      <select
        value={clientId}
        onChange={(e) => setClientId(e.target.value)}
        className="w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm"
      >
        <option value="">Select a client…</option>
        {clients.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      {inputSchema.map((f) => (
        <div key={f.name} className="space-y-1">
          <label className="text-xs font-medium">
            {f.name}
            {f.required ? ' *' : ''}
          </label>
          <input
            value={values[f.name] ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            placeholder={f.description ?? ''}
            className="w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm"
          />
        </div>
      ))}
      <button
        onClick={run}
        disabled={running || !clientId}
        className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
      >
        {running ? 'Running…' : 'Run'}
      </button>
      {log.length > 0 && (
        <pre className="max-h-40 overflow-auto rounded-md bg-muted/40 p-2 text-xs">{log.join('\n')}</pre>
      )}
      {result && (
        <div className="whitespace-pre-wrap rounded-md border border-border/60 p-3 text-sm">{result}</div>
      )}
    </div>
  )
}
