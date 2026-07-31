'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { updateAutomationSettings, updateAutomationInstructions } from '@/actions/automations'

type Automation = {
  id: string
  cronExpr: string
  digestChannel: string | null
  input: unknown
  skill: {
    displayName: string | null
    name: string
    promptTemplate: string | null
    claudeCodeSkillName: string | null
  } | null
}

const PRESETS = [
  { label: 'Daily 2 AM PHT', expr: '0 18 * * *' },
  { label: 'Every hour', expr: '0 * * * *' },
  { label: 'Weekly Mon', expr: '0 18 * * 1' },
]
const SERP_PROVIDERS = [{ value: 'MCP_SCRAPER', label: 'MCP Scraper (default)' }]

function readProvider(input: unknown): string {
  if (input && typeof input === 'object' && 'serpProvider' in input) {
    const v = (input as { serpProvider?: unknown }).serpProvider
    if (typeof v === 'string') return v
  }
  return 'MCP_SCRAPER'
}

export function AutomationSettingsPanel({ automation }: { automation: Automation }) {
  const [cronExpr, setCronExpr] = useState(automation.cronExpr)
  const [digest, setDigest] = useState(automation.digestChannel ?? '')
  const [provider, setProvider] = useState(readProvider(automation.input))
  const [instructions, setInstructions] = useState(automation.skill?.promptTemplate ?? '')
  const [pendingConfig, startConfig] = useTransition()
  const [pendingInstr, startInstr] = useTransition()

  const saveConfig = () =>
    startConfig(async () => {
      const res = await updateAutomationSettings(automation.id, {
        cronExpr: cronExpr.trim(),
        digestChannel: digest.trim() || null,
        input: { serpProvider: provider },
      })
      toast[res.ok ? 'success' : 'error'](res.ok ? 'Settings saved' : (res.error ?? 'Failed'))
    })

  const saveInstructions = () =>
    startInstr(async () => {
      const res = await updateAutomationInstructions(automation.id, instructions)
      toast[res.ok ? 'success' : 'error'](res.ok ? 'Instructions saved' : 'Failed')
    })

  return (
    <div className="space-y-8">
      {/* Instructions — the editable logic */}
      <section className="space-y-2">
        <div>
          <h3 className="text-sm font-semibold tracking-tight">Instructions</h3>
          <p className="text-[12px] text-muted-foreground">
            The full logic the agent follows for each enrolled client. Runs on the generic
            sidecar runner{' '}
            {automation.skill?.claudeCodeSkillName && (
              <code className="text-foreground/70">({automation.skill.claudeCodeSkillName})</code>
            )}
            . Placeholders: <code className="text-foreground/70">{'{{clientName}}'}</code>,{' '}
            <code className="text-foreground/70">{'{{clientAccountId}}'}</code>. The client&apos;s AI
            Context is injected automatically. Available tools:{' '}
            <code className="text-foreground/70">list_forum_mentions</code>,{' '}
            <code className="text-foreground/70">serp_search</code>,{' '}
            <code className="text-foreground/70">log_forum_mention</code>.
          </p>
        </div>
        <Textarea
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          rows={16}
          className="text-xs font-mono leading-relaxed"
          placeholder="Describe, step by step, what the agent should do…"
        />
        <div className="flex justify-end">
          <Button size="sm" onClick={saveInstructions} disabled={pendingInstr}>
            {pendingInstr ? 'Saving…' : 'Save instructions'}
          </Button>
        </div>
      </section>

      {/* Config */}
      <section className="space-y-4 max-w-md">
        <h3 className="text-sm font-semibold tracking-tight">Schedule &amp; delivery</h3>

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
          <Label htmlFor="provider" className="text-xs">SERP provider</Label>
          <select
            id="provider"
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {SERP_PROVIDERS.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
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

        <div className="flex justify-end">
          <Button size="sm" onClick={saveConfig} disabled={pendingConfig}>
            {pendingConfig ? 'Saving…' : 'Save settings'}
          </Button>
        </div>
      </section>
    </div>
  )
}
