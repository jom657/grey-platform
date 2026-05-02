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
import { Plus, Trash2 } from 'lucide-react'
import { createSkill, updateSkill, type SkillVariable, type ChainStep } from '@/actions/agents/skills'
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
  const [skillType, setSkillType] = useState<'PROMPT_ONLY' | 'HTTP' | 'CHAIN'>(
    (skill?.skillType as 'PROMPT_ONLY' | 'HTTP' | 'CHAIN') ?? 'PROMPT_ONLY'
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

  const initialVars: SkillVariable[] = Array.isArray(skill?.inputSchema)
    ? (skill.inputSchema as unknown as SkillVariable[])
    : []
  const [variables, setVariables] = useState<SkillVariable[]>(initialVars)

  const initialChainSteps: ChainStep[] = Array.isArray(skill?.chainSteps)
    ? (skill.chainSteps as unknown as ChainStep[])
    : []
  const [chainSteps, setChainSteps] = useState<ChainStep[]>(initialChainSteps)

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
        promptTemplate: skillType === 'PROMPT_ONLY' ? promptTemplate : undefined,
        httpMethod: skillType === 'HTTP' ? httpMethod : undefined,
        httpUrlTemplate: skillType === 'HTTP' ? httpUrl : undefined,
        httpBodyTemplate: skillType === 'HTTP' && httpBody ? httpBody : undefined,
        inputSchema: variables,
        chainSteps: skillType === 'CHAIN' ? chainSteps : undefined,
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
        {(['PROMPT_ONLY', 'HTTP', 'CHAIN'] as const).map((t) => (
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
            {t === 'PROMPT_ONLY' ? 'Prompt skill' : t === 'HTTP' ? 'HTTP skill' : 'Chain'}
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

      <div className="space-y-1">
        <Label>Description *</Label>
        <Textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          placeholder="Describe what this skill does and when the agent should use it"
          required
        />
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
        <div className="flex items-center justify-between">
          <Label>Input variables</Label>
          <Button type="button" size="sm" variant="outline" onClick={addVariable}>
            <Plus className="w-3.5 h-3.5 mr-1" /> Add variable
          </Button>
        </div>

        {variables.length === 0 && (
          <p className="text-xs text-muted-foreground">No variables yet — add them to define the skill&apos;s inputs.</p>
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
