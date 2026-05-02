'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Play, Save, Loader2, RotateCcw, FileUp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Card } from '@/components/ui/card'
import { testRunSkill, saveSkillSampleInput, type SkillVariable } from '@/actions/agents/skills'

interface FileValue {
  path: string
  mimeType: string
  originalName?: string
  sizeBytes?: number
}

type FieldValue = string | number | boolean | FileValue | null

interface Props {
  skillId: string
  schema: SkillVariable[]
  // JSON-shaped saved sample, coerced into the typed FieldValue map below.
  initialValues?: Record<string, unknown>
}

function coerceSavedValue(v: unknown, type: SkillVariable['type']): FieldValue {
  if (v === null || v === undefined) return type === 'boolean' ? false : type === 'number' ? 0 : ''
  if (type === 'boolean') return Boolean(v)
  if (type === 'number') return typeof v === 'number' ? v : Number(v) || 0
  if (type === 'file') {
    if (typeof v === 'object' && v !== null && 'path' in v && 'mimeType' in v) {
      return v as FileValue
    }
    return ''
  }
  return typeof v === 'string' ? v : String(v)
}

export function SkillTestRunPanel({ skillId, schema, initialValues }: Props) {
  const router = useRouter()
  const [values, setValues] = useState<Record<string, FieldValue>>(() => {
    const seed: Record<string, FieldValue> = {}
    for (const f of schema) {
      seed[f.name] = coerceSavedValue(initialValues?.[f.name], f.type)
    }
    return seed
  })
  const [running, setRunning] = useState(false)
  const [savingSample, setSavingSample] = useState(false)
  const [uploadingField, setUploadingField] = useState<string | null>(null)
  const [result, setResult] = useState<{
    ok: boolean
    output?: string
    error?: string
    durationMs?: number
  } | null>(null)

  const setValue = (name: string, value: FieldValue) =>
    setValues((prev) => ({ ...prev, [name]: value }))

  const handleFileUpload = async (fieldName: string, file: File) => {
    setUploadingField(fieldName)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/agents/skills/test-upload', { method: 'POST', body: fd })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error ?? `Upload failed (${res.status})`)
      }
      const data = (await res.json()) as FileValue
      setValue(fieldName, data)
      toast.success(`Uploaded ${data.originalName ?? 'file'}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploadingField(null)
    }
  }

  const handleRun = async () => {
    setRunning(true)
    setResult(null)
    try {
      // Coerce values into the input shape the executor expects.
      const input: Record<string, unknown> = {}
      for (const f of schema) {
        const v = values[f.name]
        if (v === '' || v === null || v === undefined) {
          if (f.required) throw new Error(`"${f.name}" is required`)
          continue
        }
        if (f.type === 'number') {
          const n = Number(v)
          if (Number.isNaN(n)) throw new Error(`"${f.name}" must be a number`)
          input[f.name] = n
        } else {
          input[f.name] = v
        }
      }

      const res = await testRunSkill({ skillId, input })
      if ('error' in res) {
        setResult({ ok: false, error: res.error as string })
        toast.error(res.error as string)
        return
      }
      if (res.success) {
        const out =
          typeof res.result === 'string'
            ? res.result
            : JSON.stringify(res.result, null, 2)
        setResult({ ok: true, output: out, durationMs: res.durationMs })
      } else {
        setResult({ ok: false, error: res.error ?? 'Unknown error', durationMs: res.durationMs })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Run failed'
      setResult({ ok: false, error: msg })
      toast.error(msg)
    } finally {
      setRunning(false)
    }
  }

  const handleSaveSample = async () => {
    setSavingSample(true)
    try {
      await saveSkillSampleInput(skillId, values)
      toast.success('Saved sample input')
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSavingSample(false)
    }
  }

  const handleLoadSample = () => {
    if (!initialValues) {
      toast.message('No saved sample yet')
      return
    }
    const next: Record<string, FieldValue> = {}
    for (const f of schema) {
      next[f.name] = coerceSavedValue(initialValues[f.name], f.type)
    }
    setValues(next)
    toast.success('Loaded sample input')
  }

  if (schema.length === 0) {
    return (
      <Card className="!py-0 p-5 text-sm text-muted-foreground">
        Add at least one input variable above to test this skill.
      </Card>
    )
  }

  return (
    <Card className="!py-0 overflow-hidden">
      <div className="p-5 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="text-sm font-semibold tracking-tight">Test Run</h3>
            <p className="text-[12px] text-muted-foreground mt-0.5">
              Execute this skill with sample inputs and inspect the result.
            </p>
          </div>
          <div className="flex gap-1.5">
            {initialValues && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleLoadSample}
                className="gap-1.5 text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Load saved
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSaveSample}
              disabled={savingSample}
              className="gap-1.5 text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              {savingSample ? 'Saving…' : 'Save as sample'}
            </Button>
          </div>
        </div>

        <div className="space-y-3">
          {schema.map((field) => (
            <FieldInput
              key={field.name}
              field={field}
              value={values[field.name]}
              onChange={(v) => setValue(field.name, v)}
              uploading={uploadingField === field.name}
              onFileSelect={(file) => handleFileUpload(field.name, file)}
              onClearFile={() => setValue(field.name, '')}
            />
          ))}
        </div>

        <Button onClick={handleRun} disabled={running} className="gap-1.5">
          {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          {running ? 'Running…' : 'Run test'}
        </Button>

        {result && (
          <div
            className={`rounded-lg border p-4 space-y-2 ${
              result.ok
                ? 'border-emerald-500/30 bg-emerald-500/[0.04]'
                : 'border-destructive/30 bg-destructive/[0.04]'
            }`}
          >
            <div className="flex items-center justify-between text-xs">
              <span
                className={`font-semibold uppercase tracking-wide ${
                  result.ok ? 'text-emerald-500' : 'text-destructive'
                }`}
              >
                {result.ok ? 'Success' : 'Failed'}
              </span>
              {result.durationMs != null && (
                <span className="text-muted-foreground tabular-nums">
                  {result.durationMs}ms
                </span>
              )}
            </div>
            <pre className="text-xs whitespace-pre-wrap break-words text-foreground/90">
              {result.ok ? result.output : result.error}
            </pre>
          </div>
        )}
      </div>
    </Card>
  )
}

interface FieldInputProps {
  field: SkillVariable
  value: FieldValue
  onChange: (v: FieldValue) => void
  uploading: boolean
  onFileSelect: (file: File) => void
  onClearFile: () => void
}

function FieldInput({
  field,
  value,
  onChange,
  uploading,
  onFileSelect,
  onClearFile,
}: FieldInputProps) {
  const labelEl = (
    <Label htmlFor={`tr-${field.name}`} className="text-xs flex items-center gap-1.5">
      {field.name}
      <span className="text-[10px] uppercase tracking-wide text-muted-foreground/70 font-mono">
        {field.type}
      </span>
      {field.required && (
        <span className="text-[10px] text-destructive">required</span>
      )}
    </Label>
  )

  if (field.type === 'boolean') {
    return (
      <div className="flex items-center gap-3">
        <Switch
          id={`tr-${field.name}`}
          checked={Boolean(value)}
          onCheckedChange={(v) => onChange(v)}
        />
        {labelEl}
      </div>
    )
  }

  if (field.type === 'file') {
    const fileVal = value && typeof value === 'object' && 'path' in value ? (value as FileValue) : null
    return (
      <div className="space-y-1.5">
        {labelEl}
        {fileVal ? (
          <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs">
            <FileUp className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="flex-1 truncate">
              {fileVal.originalName ?? 'uploaded file'}
              <span className="text-muted-foreground ml-2">
                {fileVal.mimeType}
                {fileVal.sizeBytes != null && ` · ${(fileVal.sizeBytes / 1024).toFixed(1)} KB`}
              </span>
            </span>
            <button
              type="button"
              onClick={onClearFile}
              className="text-muted-foreground hover:text-destructive"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <Input
            id={`tr-${field.name}`}
            type="file"
            accept={field.acceptedMimeTypes ?? undefined}
            disabled={uploading}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) onFileSelect(file)
            }}
            className="text-xs"
          />
        )}
        {field.description && (
          <p className="text-[11px] text-muted-foreground">{field.description}</p>
        )}
      </div>
    )
  }

  if (field.type === 'number') {
    return (
      <div className="space-y-1.5">
        {labelEl}
        <Input
          id={`tr-${field.name}`}
          type="number"
          value={typeof value === 'number' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
          className="text-sm"
        />
        {field.description && (
          <p className="text-[11px] text-muted-foreground">{field.description}</p>
        )}
      </div>
    )
  }

  if (field.type === 'url') {
    return (
      <div className="space-y-1.5">
        {labelEl}
        <Input
          id={`tr-${field.name}`}
          type="url"
          placeholder="https://…"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          className="text-sm"
        />
        {field.description && (
          <p className="text-[11px] text-muted-foreground">{field.description}</p>
        )}
      </div>
    )
  }

  // string (long-text)
  return (
    <div className="space-y-1.5">
      {labelEl}
      <Textarea
        id={`tr-${field.name}`}
        rows={3}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        className="text-sm"
      />
      {field.description && (
        <p className="text-[11px] text-muted-foreground">{field.description}</p>
      )}
    </div>
  )
}
