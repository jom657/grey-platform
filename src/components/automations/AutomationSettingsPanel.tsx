'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { FileCode2, CalendarClock, Wand2, Send, Terminal, Brain, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { updateAutomationSettings, updateAutomationInstructions } from '@/actions/automations'
import { BRAIN_SECTIONS, CREDENTIALS_KEY } from '@/lib/clients/brain'
import { BLOG_AUTOMATION_KEY } from '@/lib/blog/constants'
import { BlogHouseRulesCard } from './BlogHouseRulesCard'

type Automation = {
  id: string
  key: string
  cronExpr: string
  digestChannel: string | null
  input: unknown
  contextProfile: unknown
  skill: {
    displayName: string | null
    name: string
    promptTemplate: string | null
    claudeCodeSkillName: string | null
  } | null
}

function parseProfileSections(v: unknown): string[] | null {
  if (v && typeof v === 'object' && 'sections' in v) {
    const s = (v as { sections?: unknown }).sections
    if (Array.isArray(s)) return s.filter((x): x is string => typeof x === 'string')
  }
  return null
}

const PRESETS = [
  { label: 'Daily 2 AM PHT', expr: '0 18 * * *' },
  { label: 'Every hour', expr: '0 * * * *' },
  { label: 'Weekly Mon', expr: '0 18 * * 1' },
]
const SERP_PROVIDERS = [{ value: 'MCP_SCRAPER', label: 'MCP Scraper (default)' }]
const TOKENS = ['{{clientName}}', '{{clientAccountId}}']
const TOOLS = ['list_forum_mentions', 'serp_search', 'log_forum_mention']
const BLOG_TOOLS = ['blog_run_context', 'blog_research_submit', 'blog_photo_preview', 'blog_submit']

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
  const initialSections = parseProfileSections(automation.contextProfile)
  const [ctxMode, setCtxMode] = useState<'whole' | 'specific'>(initialSections ? 'specific' : 'whole')
  const [ctxSections, setCtxSections] = useState<string[]>(initialSections ?? [])
  const [customKey, setCustomKey] = useState('')
  const [credConfirm, setCredConfirm] = useState(false)
  const [pendingConfig, startConfig] = useTransition()
  const [pendingInstr, startInstr] = useTransition()
  const [pendingCtx, startCtx] = useTransition()

  const toggleSection = (key: string) =>
    setCtxSections((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]))
  const addSectionKey = (k: string) => setCtxSections((s) => (s.includes(k) ? s : [...s, k]))
  const addCustomKey = () => {
    const k = customKey.trim()
    if (!k) return
    // "Credentials" is the sensitive dedicated field — confirm before including.
    if (k.toLowerCase() === CREDENTIALS_KEY) {
      setCredConfirm(true)
      return
    }
    addSectionKey(k)
    setCustomKey('')
  }
  const confirmCredentials = () => {
    addSectionKey(CREDENTIALS_KEY)
    setCustomKey('')
    setCredConfirm(false)
  }
  const fixedKeys = new Set<string>(BRAIN_SECTIONS.map((s) => s.key))
  const customChips = ctxSections.filter((k) => !fixedKeys.has(k))

  const saveContext = () =>
    startCtx(async () => {
      const res = await updateAutomationSettings(automation.id, {
        contextProfile: ctxMode === 'whole' ? null : { sections: ctxSections },
      })
      toast[res.ok ? 'success' : 'error'](res.ok ? 'Context saved' : (res.error ?? 'Failed'))
    })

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

  // Blog & Social: the process is code-owned (re-seeded with each release), so it's
  // read-only here; the team's own rules go in the House rules card instead.
  const isBlog = automation.key === BLOG_AUTOMATION_KEY
  const tools = isBlog ? BLOG_TOOLS : TOOLS

  return (
    <div className="space-y-5">
      {isBlog && <BlogHouseRulesCard />}

      {/* Instructions — the editable logic */}
      <SectionCard
        icon={FileCode2}
        title={isBlog ? 'Process (managed by MagnetOS)' : 'Instructions'}
        description={
          isBlog
            ? 'The fixed steps every run follows: research, writing structure, tool calls. Read-only; it updates with MagnetOS releases. Put your own rules in House rules above.'
            : 'The full logic the agent follows for each enrolled client — this is what the automation does.'
        }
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
            {tools.map((t) => (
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
          readOnly={isBlog}
          rows={isBlog ? 10 : 16}
          className={`font-mono text-xs leading-relaxed ${isBlog ? 'bg-muted/30 text-muted-foreground' : ''}`}
          placeholder="Describe, step by step, what the agent should do…"
        />
        {!isBlog && (
          <div className="mt-3 flex justify-end">
            <Button size="sm" onClick={saveInstructions} disabled={pendingInstr} className="gap-1.5">
              <Wand2 className="h-3.5 w-3.5" />
              {pendingInstr ? 'Saving…' : 'Save instructions'}
            </Button>
          </div>
        )}
      </SectionCard>

      {/* Client context injection */}
      <SectionCard
        icon={Brain}
        title="Client context"
        description="How much of each client's Brain is injected into this automation's runs."
      >
        <div className="space-y-3">
          {(
            [
              ['whole', 'Whole Brain', 'Inject the client’s full context (all sections + raw notes). Default — safest.'],
              ['specific', 'Only selected sections', 'Inject just the sections you pick below.'],
            ] as const
          ).map(([mode, title, desc]) => (
            <label
              key={mode}
              className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors ${
                ctxMode === mode ? 'border-primary/40 bg-primary/5' : 'border-border/60 hover:bg-muted/40'
              }`}
            >
              <input
                type="radio"
                name="ctxMode"
                checked={ctxMode === mode}
                onChange={() => setCtxMode(mode)}
                className="mt-0.5"
              />
              <div>
                <div className="text-[13px] font-medium">{title}</div>
                <div className="text-[11px] text-muted-foreground">{desc}</div>
              </div>
            </label>
          ))}

          {ctxMode === 'specific' && (
            <div className="space-y-3 rounded-lg border border-border/50 bg-muted/25 p-3">
              <div className="grid gap-2 sm:grid-cols-2">
                {BRAIN_SECTIONS.map((s) => (
                  <label key={s.key} className="flex items-center gap-2 text-[12px]">
                    <Checkbox
                      checked={ctxSections.includes(s.key)}
                      onCheckedChange={() => toggleSection(s.key)}
                    />
                    {s.label}
                  </label>
                ))}
              </div>

              <div className="space-y-1.5 border-t border-border/40 pt-2.5">
                <Label className="text-[11px] text-muted-foreground">
                  Custom section names (must match a client’s custom section). Type
                  “Credentials” to include secrets — excluded by default, and you’ll be asked to
                  confirm the risk.
                </Label>
                <div className="flex flex-wrap gap-1.5">
                  {customChips.map((k) => (
                    <span
                      key={k}
                      className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[11px] text-primary ring-1 ring-inset ring-primary/20"
                    >
                      {k}
                      <button onClick={() => toggleSection(k)} aria-label={`Remove ${k}`}>
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2">
                  <Input
                    value={customKey}
                    onChange={(e) => setCustomKey(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addCustomKey()
                      }
                    }}
                    placeholder="e.g. Promo links"
                    className="h-8 text-xs"
                  />
                  <Button size="sm" variant="secondary" onClick={addCustomKey} disabled={!customKey.trim()}>
                    <Plus className="h-3.5 w-3.5" /> Add
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="mt-4 flex justify-end border-t border-border/40 pt-4">
          <Button size="sm" onClick={saveContext} disabled={pendingCtx}>
            {pendingCtx ? 'Saving…' : 'Save context'}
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

      <AlertDialog open={credConfirm} onOpenChange={setCredConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Include the Credentials section?</AlertDialogTitle>
            <AlertDialogDescription>
              Credentials are excluded from AI runs by default. Adding this section means each run
              will send the client’s secrets (logins, keys, SSH, etc.) to the LLM provider, which
              may log or retain them. Only include it if this automation genuinely needs to use
              those credentials.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmCredentials}>Include anyway</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
