'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Plus, Trash2, Sparkles, Loader2, Check, X } from 'lucide-react'
import {
  createSkill,
  updateSkill,
  polishSkillDescription,
  polishSkillVariables,
  type SkillVariable,
  type ChainStep,
} from '@/actions/agents/skills'
import type { Skill } from '@/types/agents'

// Lightweight skill summary for the chain step picker — just enough to show
// what's available without loading full skill bodies.
export interface AvailableSkill {
  id: string
  name: string
  displayName: string
  skillType: string
  inputSchema: unknown
}

interface Props {
  skill?: Skill
  onSuccess?: () => void
  // All non-CHAIN skills available to compose into chains. The current skill
  // (during edit) is filtered out by the editor itself.
  availableSkills?: AvailableSkill[]
}

export function SkillBuilder({ skill, onSuccess, availableSkills = [] }: Props) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [skillType, setSkillType] = useState<'PROMPT_ONLY' | 'HTTP' | 'CHAIN' | 'CLAUDE_CODE'>(
    (skill?.skillType as 'PROMPT_ONLY' | 'HTTP' | 'CHAIN' | 'CLAUDE_CODE') ?? 'PROMPT_ONLY'
  )

  // Form fields
  const [name, setName] = useState(skill?.name ?? '')
  const [displayName, setDisplayName] = useState(skill?.displayName ?? '')
  const [description, setDescription] = useState(skill?.description ?? '')
  const [promptTemplate, setPromptTemplate] = useState(skill?.promptTemplate ?? '')
  const [httpMethod, setHttpMethod] = useState(
    (skill?.httpMethod as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE') ?? 'GET'
  )
  const [httpUrl, setHttpUrl] = useState(skill?.httpUrlTemplate ?? '')
  const [httpBody, setHttpBody] = useState(skill?.httpBodyTemplate ?? '')
  const [claudeCodeSkillName, setClaudeCodeSkillName] = useState(skill?.claudeCodeSkillName ?? '')

  const initialVars: SkillVariable[] = Array.isArray(skill?.inputSchema)
    ? (skill.inputSchema as unknown as SkillVariable[])
    : []
  const [variables, setVariables] = useState<SkillVariable[]>(initialVars)

  const initialChainSteps: ChainStep[] = Array.isArray(skill?.chainSteps)
    ? (skill.chainSteps as unknown as ChainStep[])
    : []
  const [chainSteps, setChainSteps] = useState<ChainStep[]>(initialChainSteps)

  // Description AI-assist state. The button is enabled only when both the
  // description and the type-specific implementation field have content — the
  // LLM polishes the admin's wording, it doesn't invent from nothing.
  const [polishing, setPolishing] = useState(false)
  const [suggestion, setSuggestion] = useState<string | null>(null)

  const implementationContext =
    skillType === 'PROMPT_ONLY'
      ? promptTemplate
      : skillType === 'HTTP'
        ? [httpUrl, httpBody].filter(Boolean).join('\n\n')
        : chainSteps
            .filter((s) => s.skillId)
            .map(
              (s, i) =>
                `Step ${i + 1}: ${s.skillName || s.skillId} (bindings: ${JSON.stringify(s.inputBindings)})`,
            )
            .join('\n')

  const canPolish =
    description.trim().length > 0 && implementationContext.trim().length > 0 && !polishing

  const handlePolish = async () => {
    if (!canPolish) return
    setPolishing(true)
    setSuggestion(null)
    try {
      const result = await polishSkillDescription({
        description,
        displayName,
        skillType,
        implementationContext,
      })
      if ('error' in result) {
        toast.error(result.error)
        return
      }
      setSuggestion(result.polished)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to polish description')
    } finally {
      setPolishing(false)
    }
  }

  const acceptSuggestion = () => {
    if (suggestion) setDescription(suggestion)
    setSuggestion(null)
  }

  const discardSuggestion = () => {
    setSuggestion(null)
  }

  // Variables AI-assist state. Gated on having at least one variable + a
  // non-empty implementation context. The LLM polishes names to snake_case,
  // fills extraction-friendly descriptions, and may add NEW variables when
  // the implementation references undeclared {{placeholders}}.
  const [polishingVars, setPolishingVars] = useState(false)
  const [varsSuggestion, setVarsSuggestion] = useState<
    | { variables: SkillVariable[]; notes: string[] }
    | null
  >(null)

  const hasAnyVarContent = variables.some(
    (v) => v.name.trim().length > 0 || (v.description ?? '').trim().length > 0,
  )
  const canPolishVars =
    hasAnyVarContent && implementationContext.trim().length > 0 && !polishingVars

  const handlePolishVars = async () => {
    if (!canPolishVars) return
    setPolishingVars(true)
    setVarsSuggestion(null)
    try {
      const result = await polishSkillVariables({
        variables,
        displayName,
        skillType,
        implementationContext,
      })
      if ('error' in result) {
        toast.error(result.error)
        return
      }
      setVarsSuggestion(result)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to polish variables')
    } finally {
      setPolishingVars(false)
    }
  }

  const acceptVarsSuggestion = () => {
    if (varsSuggestion) setVariables(varsSuggestion.variables)
    setVarsSuggestion(null)
  }

  const discardVarsSuggestion = () => {
    setVarsSuggestion(null)
  }

  // Build a per-row diff between current variables and the proposed list so
  // the suggestion panel can flag renames, type changes, description updates,
  // and brand-new variables.
  const varsDiff = (() => {
    if (!varsSuggestion) return null
    const byOldName = new Map(variables.map((v) => [v.name.trim().toLowerCase(), v]))
    const usedOldNames = new Set<string>()
    type Row = {
      proposed: SkillVariable
      status: 'new' | 'unchanged' | 'updated'
      previousName?: string
      changes: string[]
    }
    const rows: Row[] = varsSuggestion.variables.map((p) => {
      // Match by normalized name first, then fall back to first unused with
      // the same description if the LLM renamed.
      const directMatch = byOldName.get(p.name.toLowerCase())
      let original = directMatch && !usedOldNames.has(directMatch.name)
        ? directMatch
        : undefined
      if (!original) {
        for (const v of variables) {
          const key = v.name.trim().toLowerCase()
          if (usedOldNames.has(v.name)) continue
          // Heuristic rename: same description + same type → same variable.
          if (
            (v.description ?? '').trim() === (p.description ?? '').trim() &&
            v.type === p.type &&
            (v.description ?? '').trim().length > 0
          ) {
            original = v
            break
          }
          // Slug-ish match: "Post topic" → "post_topic"
          const slug = key.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
          if (slug && slug === p.name) {
            original = v
            break
          }
        }
      }
      if (!original) return { proposed: p, status: 'new', changes: [] }
      usedOldNames.add(original.name)
      const changes: string[] = []
      if (original.name !== p.name) changes.push(`renamed from ${original.name || '(blank)'}`)
      if (original.type !== p.type) changes.push(`type ${original.type} → ${p.type}`)
      if ((original.description ?? '').trim() !== (p.description ?? '').trim()) {
        changes.push('description rewritten')
      }
      if (original.required !== p.required) {
        changes.push(p.required ? 'now required' : 'now optional')
      }
      return {
        proposed: p,
        status: changes.length > 0 ? 'updated' : 'unchanged',
        previousName: original.name !== p.name ? original.name : undefined,
        changes,
      }
    })
    const droppedCount = variables.filter((v) => !usedOldNames.has(v.name)).length
    return { rows, droppedCount }
  })()

  const addVariable = () => {
    setVariables((prev) => [
      ...prev,
      { name: '', type: 'string', required: true, description: '' },
    ])
  }

  const updateVar = (i: number, patch: Partial<SkillVariable>) => {
    setVariables((prev) => prev.map((v, idx) => (idx === i ? { ...v, ...patch } : v)))
  }

  const removeVar = (i: number) => {
    setVariables((prev) => prev.filter((_, idx) => idx !== i))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const data = {
        name,
        displayName,
        description,
        skillType,
        promptTemplate:
          skillType === 'PROMPT_ONLY' || skillType === 'CLAUDE_CODE' ? promptTemplate : undefined,
        httpMethod: skillType === 'HTTP' ? httpMethod : undefined,
        httpUrlTemplate: skillType === 'HTTP' ? httpUrl : undefined,
        httpBodyTemplate: skillType === 'HTTP' && httpBody ? httpBody : undefined,
        inputSchema: variables,
        chainSteps: skillType === 'CHAIN' ? chainSteps : undefined,
        claudeCodeSkillName: skillType === 'CLAUDE_CODE' ? claudeCodeSkillName : undefined,
        maxExecutionMs: 30_000,
      }

      const result = skill
        ? await updateSkill(skill.id, data)
        : await createSkill(data)

      if ('error' in result) {
        toast.error(result.error as string)
        return
      }

      toast.success(skill ? 'Skill updated' : 'Skill created')
      router.push('/agents/skills')
      onSuccess?.()
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Type */}
      <div className="flex gap-3">
        {(['PROMPT_ONLY', 'HTTP', 'CHAIN', 'CLAUDE_CODE'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setSkillType(t)}
            className={`px-4 py-2 rounded-lg border text-sm font-medium transition-colors ${
              skillType === t
                ? 'bg-primary text-primary-foreground border-primary'
                : 'border-border hover:bg-muted'
            }`}
          >
            {t === 'PROMPT_ONLY'
              ? 'Prompt skill'
              : t === 'HTTP'
                ? 'HTTP skill'
                : t === 'CHAIN'
                  ? 'Chain'
                  : 'Claude Code'}
          </button>
        ))}
      </div>

      {/* Identity */}
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label>Internal name *</Label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))}
            placeholder="summarize_page"
            required
          />
          <p className="text-xs text-muted-foreground">Lowercase, underscores only</p>
        </div>
        <div className="space-y-1">
          <Label>Display name *</Label>
          <Input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Summarize Web Page"
            required
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3">
          <Label>Description *</Label>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={handlePolish}
            disabled={!canPolish}
            className="h-7 gap-1.5 px-2.5 text-[12px] text-amber-600 dark:text-amber-300 hover:text-amber-700 dark:hover:text-amber-200 hover:bg-amber-500/10 disabled:opacity-50 disabled:hover:bg-transparent"
            title={
              !canPolish && !polishing
                ? "Write a description and the skill's implementation first"
                : 'Refine wording with AI'
            }
          >
            {polishing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {polishing ? 'Improving…' : 'Improve with AI'}
          </Button>
        </div>
        <Textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          placeholder="Describe what this skill does and when the agent should use it"
          required
        />
        <p className="text-[11px] text-muted-foreground">
          {canPolish || polishing ? (
            <>Click <span className="text-amber-600 dark:text-amber-300 font-medium">✨ Improve with AI</span> to refine wording so the agent picks this skill reliably.</>
          ) : (
            <>Write an initial description and the skill&apos;s implementation first — then ✨ <span className="text-amber-600/80 dark:text-amber-300/80">Improve with AI</span> polishes your wording so the agent picks this skill reliably.</>
          )}
        </p>

        {suggestion && (
          <div className="relative mt-2 rounded-lg border border-amber-500/30 bg-gradient-to-b from-amber-500/[0.06] via-card to-card p-3 shadow-sm">
            <div
              className="pointer-events-none absolute -top-8 -right-8 h-20 w-20 rounded-full blur-3xl opacity-60 bg-amber-500/20"
              aria-hidden
            />
            <div className="relative flex items-start justify-between gap-3 mb-1.5">
              <p className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-amber-600 dark:text-amber-300">
                <Sparkles className="h-3 w-3" />
                Suggested rewrite
              </p>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={discardSuggestion}
                  className="h-7 gap-1 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                  Discard
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={acceptSuggestion}
                  className="h-7 gap-1 px-2.5 text-[11.5px] bg-amber-500 text-white hover:bg-amber-600 dark:bg-amber-500 dark:hover:bg-amber-400"
                >
                  <Check className="h-3.5 w-3.5" />
                  Accept
                </Button>
              </div>
            </div>
            <p className="relative text-[13px] leading-relaxed text-foreground/95 whitespace-pre-wrap">
              {suggestion}
            </p>
          </div>
        )}
      </div>

      {/* Prompt template */}
      {skillType === 'PROMPT_ONLY' && (
        <div className="space-y-1">
          <Label>Prompt template *</Label>
          <Textarea
            value={promptTemplate}
            onChange={(e) => setPromptTemplate(e.target.value)}
            rows={8}
            placeholder={"Summarize the following URL content:\n\nURL: {{url}}\n\nReturn a 3-bullet summary."}
            className="font-mono text-sm"
            required
          />
          <p className="text-xs text-muted-foreground">
            Use <code className="bg-muted px-1 rounded">{'{{variableName}}'}</code> for input variables
          </p>
        </div>
      )}

      {/* Claude Code (sidecar) config */}
      {skillType === 'CLAUDE_CODE' && (
        <div className="space-y-4">
          <div className="space-y-1">
            <Label>Claude Code skill name *</Label>
            <Input
              value={claudeCodeSkillName}
              onChange={(e) => setClaudeCodeSkillName(e.target.value)}
              placeholder="gbp-post-writer"
              required
            />
            <p className="text-xs text-muted-foreground">
              Name of the skill in the sidecar&apos;s{' '}
              <code className="bg-muted px-1 rounded">.claude/skills/</code>. Runs headlessly via the
              Claude Code sidecar (Max subscription — internal use only).
            </p>
          </div>
          <div className="space-y-1">
            <Label>Prompt template *</Label>
            <Textarea
              value={promptTemplate}
              onChange={(e) => setPromptTemplate(e.target.value)}
              rows={6}
              placeholder={
                'Use the gbp-post-writer skill to write a {{postType}} post for {{businessName}}. Topic: {{topic}}.'
              }
              className="font-mono text-sm"
              required
            />
            <p className="text-xs text-muted-foreground">
              Sent to the sidecar as the instruction. Use{' '}
              <code className="bg-muted px-1 rounded">{'{{variableName}}'}</code> for input variables.
            </p>
          </div>
        </div>
      )}

      {/* HTTP config */}
      {skillType === 'HTTP' && (
        <div className="space-y-3">
          <div className="flex gap-3 items-end">
            <div className="w-28 shrink-0 space-y-1">
              <Label>Method</Label>
              <Select
                value={httpMethod}
                onValueChange={(v) => setHttpMethod(v as typeof httpMethod)}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                    <SelectItem key={m} value={m}>{m}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex-1 space-y-1">
              <Label>URL template *</Label>
              <Input
                value={httpUrl}
                onChange={(e) => setHttpUrl(e.target.value)}
                placeholder="https://api.example.com/data/{{id}}"
                required
              />
            </div>
          </div>
          {httpMethod !== 'GET' && (
            <div className="space-y-1">
              <Label>Request body template (JSON)</Label>
              <Textarea
                value={httpBody}
                onChange={(e) => setHttpBody(e.target.value)}
                rows={4}
                placeholder={'{"query": "{{query}}"}'}
                className="font-mono text-sm"
              />
            </div>
          )}
        </div>
      )}

      {/* Chain steps */}
      {skillType === 'CHAIN' && (
        <ChainStepsEditor
          steps={chainSteps}
          chainInputVariables={variables}
          availableSkills={availableSkills.filter(
            (s) => s.id !== skill?.id && s.skillType !== 'CHAIN',
          )}
          onChange={setChainSteps}
        />
      )}

      {/* Input variables */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Label>Input variables</Label>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={handlePolishVars}
              disabled={!canPolishVars}
              className="h-7 gap-1.5 px-2.5 text-[12px] text-amber-600 dark:text-amber-300 hover:text-amber-700 dark:hover:text-amber-200 hover:bg-amber-500/10 disabled:opacity-50 disabled:hover:bg-transparent"
              title={
                !canPolishVars && !polishingVars
                  ? "Add at least one variable and fill in the skill's implementation first"
                  : 'Polish names + descriptions, suggest missing variables'
              }
            >
              {polishingVars ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {polishingVars ? 'Improving…' : 'Improve with AI'}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={addVariable}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Add variable
            </Button>
          </div>
        </div>

        {variables.length === 0 && (
          <p className="text-xs text-muted-foreground">No variables yet — add them to define the skill&apos;s inputs.</p>
        )}
        {variables.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            {canPolishVars || polishingVars ? (
              <>Click <span className="text-amber-600 dark:text-amber-300 font-medium">✨ Improve with AI</span> to normalize names to snake_case, polish descriptions, and suggest any variables referenced in your prompt but not declared.</>
            ) : (
              <>Add an initial variable and the skill&apos;s implementation first — then ✨ <span className="text-amber-600/80 dark:text-amber-300/80">Improve with AI</span> normalizes names, polishes descriptions, and suggests missing variables.</>
            )}
          </p>
        )}

        {varsSuggestion && varsDiff && (
          <div className="relative mt-2 rounded-lg border border-amber-500/30 bg-gradient-to-b from-amber-500/[0.06] via-card to-card p-3 shadow-sm space-y-2.5">
            <div
              className="pointer-events-none absolute -top-8 -right-8 h-20 w-20 rounded-full blur-3xl opacity-60 bg-amber-500/20"
              aria-hidden
            />
            <div className="relative flex items-start justify-between gap-3">
              <p className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-amber-600 dark:text-amber-300">
                <Sparkles className="h-3 w-3" />
                Suggested variables
                <span className="ml-1 text-muted-foreground/70 normal-case tracking-normal">
                  ·{' '}
                  {varsDiff.rows.filter((r) => r.status === 'new').length} new ·{' '}
                  {varsDiff.rows.filter((r) => r.status === 'updated').length} updated ·{' '}
                  {varsDiff.rows.filter((r) => r.status === 'unchanged').length} unchanged
                  {varsDiff.droppedCount > 0 ? ` · ${varsDiff.droppedCount} removed` : ''}
                </span>
              </p>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={discardVarsSuggestion}
                  className="h-7 gap-1 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                  Discard
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={acceptVarsSuggestion}
                  className="h-7 gap-1 px-2.5 text-[11.5px] bg-amber-500 text-white hover:bg-amber-600 dark:bg-amber-500 dark:hover:bg-amber-400"
                >
                  <Check className="h-3.5 w-3.5" />
                  Accept all
                </Button>
              </div>
            </div>

            <div className="relative space-y-1.5">
              {varsDiff.rows.map((row, i) => (
                <div
                  key={`${row.proposed.name}-${i}`}
                  className={`flex items-start gap-2 p-2 rounded-md border text-[12px] ${
                    row.status === 'new'
                      ? 'border-emerald-500/30 bg-emerald-500/[0.04]'
                      : row.status === 'updated'
                        ? 'border-amber-500/25 bg-amber-500/[0.03]'
                        : 'border-border/50 bg-card/40 opacity-80'
                  }`}
                >
                  <span
                    className={`shrink-0 mt-0.5 inline-flex items-center px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase tracking-[0.08em] ${
                      row.status === 'new'
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                        : row.status === 'updated'
                          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                          : 'bg-muted/60 text-muted-foreground'
                    }`}
                  >
                    {row.status}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <code className="text-[11.5px] font-mono font-semibold text-foreground">
                        {row.proposed.name}
                      </code>
                      <span className="text-[10px] text-muted-foreground font-mono">{row.proposed.type}</span>
                      <Badge variant={row.proposed.required ? 'default' : 'outline'} className="text-[9px] h-4 px-1.5">
                        {row.proposed.required ? 'required' : 'optional'}
                      </Badge>
                      {row.previousName && (
                        <span className="text-[10.5px] text-muted-foreground">
                          ← <code className="font-mono">{row.previousName}</code>
                        </span>
                      )}
                    </div>
                    {row.proposed.description && (
                      <p className="mt-1 text-[11.5px] text-foreground/85 leading-snug">
                        {row.proposed.description}
                      </p>
                    )}
                    {row.changes.length > 0 && (
                      <p className="mt-1 text-[10.5px] text-amber-600/80 dark:text-amber-300/70">
                        {row.changes.join(' · ')}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {varsSuggestion.notes.length > 0 && (
              <div className="relative pt-1 border-t border-amber-500/15">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground mb-1">
                  Notes
                </p>
                <ul className="space-y-0.5">
                  {varsSuggestion.notes.map((n, i) => (
                    <li key={i} className="text-[11.5px] text-foreground/80 leading-snug">
                      · {n}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {variables.map((v, i) => (
          <div key={i} className="flex gap-2 items-start p-2 border rounded-lg">
            <Input
              value={v.name}
              onChange={(e) => updateVar(i, { name: e.target.value })}
              placeholder="variable_name"
              className="w-32 text-xs font-mono h-8"
            />
            <Select
              value={v.type}
              onValueChange={(t) => updateVar(i, { type: t as SkillVariable['type'] })}
            >
              <SelectTrigger className="w-24 h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="string">string</SelectItem>
                <SelectItem value="number">number</SelectItem>
                <SelectItem value="boolean">boolean</SelectItem>
                <SelectItem value="url">url</SelectItem>
                <SelectItem value="file">file</SelectItem>
              </SelectContent>
            </Select>
            <Input
              value={v.description ?? ''}
              onChange={(e) => updateVar(i, { description: e.target.value })}
              placeholder="Description"
              className="flex-1 text-xs h-8"
            />
            <button
              type="button"
              onClick={() => updateVar(i, { required: !v.required })}
              className="shrink-0 mt-1"
            >
              <Badge variant={v.required ? 'default' : 'outline'} className="text-[10px] cursor-pointer">
                {v.required ? 'required' : 'optional'}
              </Badge>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-destructive"
              onClick={() => removeVar(i)}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        ))}
      </div>

      <Button type="submit" disabled={loading}>
        {loading ? 'Saving…' : skill ? 'Update skill' : 'Create skill'}
      </Button>
    </form>
  )
}

interface ChainStepsEditorProps {
  steps: ChainStep[]
  chainInputVariables: SkillVariable[]
  availableSkills: AvailableSkill[]
  onChange: (next: ChainStep[]) => void
}

function ChainStepsEditor({
  steps,
  chainInputVariables,
  availableSkills,
  onChange,
}: ChainStepsEditorProps) {
  const addStep = (skillId: string) => {
    const sk = availableSkills.find((s) => s.id === skillId)
    if (!sk) return
    const inputBindings: Record<string, string> = {}
    if (Array.isArray(sk.inputSchema)) {
      for (const v of sk.inputSchema as SkillVariable[]) {
        inputBindings[v.name] = ''
      }
    }
    onChange([...steps, { skillId: sk.id, skillName: sk.name, inputBindings }])
  }

  const removeStep = (i: number) => {
    onChange(steps.filter((_, idx) => idx !== i))
  }

  const updateBinding = (i: number, field: string, value: string) => {
    onChange(
      steps.map((s, idx) =>
        idx === i ? { ...s, inputBindings: { ...s.inputBindings, [field]: value } } : s,
      ),
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <Label>Chain steps</Label>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Each step runs another skill. Bind its inputs to chain inputs
            (<code className="bg-muted px-1 rounded">$inputs.field</code>),
            previous output (<code className="bg-muted px-1 rounded">$prev</code>),
            specific step output (<code className="bg-muted px-1 rounded">$steps[0].output</code>),
            or a literal value.
          </p>
        </div>
        <Select onValueChange={(v) => addStep(v)} value="">
          <SelectTrigger className="w-44">
            <SelectValue placeholder="+ Add step…" />
          </SelectTrigger>
          <SelectContent>
            {availableSkills.length === 0 ? (
              <div className="px-3 py-2 text-xs text-muted-foreground">
                No skills available
              </div>
            ) : (
              availableSkills.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.displayName}
                </SelectItem>
              ))
            )}
          </SelectContent>
        </Select>
      </div>

      {steps.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No steps yet. Add at least one to define what this chain runs.
        </p>
      )}

      {steps.map((step, i) => {
        const sk = availableSkills.find((s) => s.id === step.skillId)
        const subSchema: SkillVariable[] =
          sk && Array.isArray(sk.inputSchema) ? (sk.inputSchema as SkillVariable[]) : []
        return (
          <div key={i} className="border rounded-lg p-3 space-y-2.5 bg-muted/20">
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="text-[10px] tabular-nums">
                {i + 1}
              </Badge>
              <span className="font-semibold text-sm">{sk?.displayName ?? step.skillName}</span>
              <Badge variant="secondary" className="text-[10px]">
                {sk?.skillType ?? '?'}
              </Badge>
              <div className="flex-1" />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-destructive"
                onClick={() => removeStep(i)}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>

            {subSchema.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                This skill takes no inputs.
              </p>
            ) : (
              <div className="space-y-1.5">
                {subSchema.map((field) => (
                  <div key={field.name} className="grid grid-cols-[160px_1fr] gap-2 items-center">
                    <code className="text-[11px] text-muted-foreground font-mono truncate">
                      {field.name}
                      <span className="opacity-60 ml-1">({field.type})</span>
                    </code>
                    <Input
                      value={step.inputBindings[field.name] ?? ''}
                      onChange={(e) => updateBinding(i, field.name, e.target.value)}
                      placeholder={
                        i === 0
                          ? '$inputs.fieldName or literal'
                          : '$prev or $inputs.fieldName or literal'
                      }
                      className="h-7 text-xs font-mono"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}

      {chainInputVariables.length > 0 && (
        <div className="text-[11px] text-muted-foreground">
          Available chain inputs:{' '}
          {chainInputVariables.map((v) => (
            <code key={v.name} className="bg-muted px-1 rounded mr-1">
              $inputs.{v.name}
            </code>
          ))}
        </div>
      )}
    </div>
  )
}
