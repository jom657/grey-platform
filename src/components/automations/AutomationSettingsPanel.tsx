'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { FileCode2, CalendarClock, Wand2, Send, Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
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
const TOKENS = ['{{clientName}}', '{{clientAccountId}}']
const TOOLS = ['list_forum_mentions', 'serp_search', 'log_forum_mention']

function readProvider(input: unknown): string {
  if (input && typeof input === 'object' && 'serpProvider' in input) {
    const v = (input as { serpProvider?: unknown }).serpProvider
    if (typeof v === 'string') return v
  }
  return 'MCP_SCRAPER'
}

function SectionCard({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: typeof FileCode2
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <section className="rounded-2xl border border-border/60 bg-card p-5 shadow-xs">
      <div className="mb-4 flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/12 ring-1 ring-inset ring-primary/20">
          <Icon className="h-4.5 w-4.5 text-primary" />
        </div>
        <div>
          <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
          <p className="text-[12px] text-muted-foreground">{description}</p>
        </div>
      </div>
      {children}
    </section>
  )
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
    <div className="space-y-5">
      {/* Instructions — the editable logic */}
      <SectionCard
        icon={FileCode2}
        title="Instructions"
        description="The full logic the agent follows for each enrolled client — this is what the automation does."
      >
        <div className="mb-3 space-y-2 rounded-lg border border-border/50 bg-muted/25 p-3 text-[11px] text-muted-foreground">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-foreground/70">Runner</span>
            {automation.skill?.claudeCodeSkillName ? (
              <code className="inline-flex items-center gap-1 rounded bg-background/60 px-1.5 py-0.5 font-mono text-foreground/80 ring-1 ring-inset ring-border/50">
                <Terminal className="h-3 w-3" /> {automation.skill.claudeCodeSkillName}
              </code>
            ) : (
              <span>sidecar</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-foreground/70">Placeholders</span>
            {TOKENS.map((t) => (
              <code
                key={t}
                className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-primary ring-1 ring-inset ring-primary/20"
              >
                {t}
              </code>
            ))}
            <span>· client AI Context injected automatically</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-foreground/70">Tools</span>
            {TOOLS.map((t) => (
              <code
                key={t}
                className="rounded bg-background/60 px-1.5 py-0.5 font-mono text-foreground/80 ring-1 ring-inset ring-border/50"
              >
                {t}
              </code>
            ))}
          </div>
        </div>
        <Textarea
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          rows={16}
          className="font-mono text-xs leading-relaxed"
          placeholder="Describe, step by step, what the agent should do…"
        />
        <div className="mt-3 flex justify-end">
          <Button size="sm" onClick={saveInstructions} disabled={pendingInstr} className="gap-1.5">
            <Wand2 className="h-3.5 w-3.5" />
            {pendingInstr ? 'Saving…' : 'Save instructions'}
          </Button>
        </div>
      </SectionCard>

      {/* Schedule & delivery */}
      <SectionCard
        icon={CalendarClock}
        title="Schedule & delivery"
        description="When the automation runs for all enrolled clients, and where the digest lands."
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="cron" className="text-xs">
              Schedule (cron)
            </Label>
            <Input
              id="cron"
              value={cronExpr}
              onChange={(e) => setCronExpr(e.target.value)}
              className="h-8 font-mono text-xs"
            />
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {PRESETS.map((p) => {
                const active = cronExpr.trim() === p.expr
                return (
                  <button
                    key={p.expr}
                    type="button"
                    onClick={() => setCronExpr(p.expr)}
                    className={`rounded-md px-2 py-0.5 text-[11px] ring-1 ring-inset transition-colors ${
                      active
                        ? 'bg-primary/12 text-primary ring-primary/30'
                        : 'text-muted-foreground ring-border/60 hover:bg-muted/60'
                    }`}
                  >
                    {p.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="provider" className="text-xs">
              SERP provider
            </Label>
            <Select value={provider} onValueChange={setProvider}>
              <SelectTrigger id="provider" className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SERP_PROVIDERS.map((p) => (
                  <SelectItem key={p.value} value={p.value} className="text-xs">
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="digest" className="flex items-center gap-1.5 text-xs">
              <Send className="h-3.5 w-3.5 text-muted-foreground" />
              Discord digest channel
            </Label>
            <Input
              id="digest"
              value={digest}
              onChange={(e) => setDigest(e.target.value)}
              placeholder="forum-mentions"
              className="h-8 text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              Leave blank to skip the post-run digest.
            </p>
          </div>
        </div>

        <div className="mt-4 flex justify-end border-t border-border/40 pt-4">
          <Button size="sm" onClick={saveConfig} disabled={pendingConfig}>
            {pendingConfig ? 'Saving…' : 'Save settings'}
          </Button>
        </div>
      </SectionCard>
    </div>
  )
}
