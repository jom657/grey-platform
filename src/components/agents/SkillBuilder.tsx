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
import { createSkill, updateSkill, type SkillVariable } from '@/actions/agents/skills'
import type { Skill } from '@/types/agents'

interface Props {
  skill?: Skill
  onSuccess?: () => void
}

export function SkillBuilder({ skill, onSuccess }: Props) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [skillType, setSkillType] = useState<'PROMPT_ONLY' | 'HTTP'>(
    (skill?.skillType as 'PROMPT_ONLY' | 'HTTP') ?? 'PROMPT_ONLY'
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
    <form onSubmit={handleSubmit} className="space-y-5 max-w-2xl">
      {/* Type */}
      <div className="flex gap-3">
        {(['PROMPT_ONLY', 'HTTP'] as const).map((t) => (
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
            {t === 'PROMPT_ONLY' ? 'Prompt skill' : 'HTTP skill'}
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
