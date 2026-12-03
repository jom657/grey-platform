'use client'

import { useState, useEffect, useRef, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { createEmailTemplate, updateEmailTemplate } from '@/actions/email-templates'
import { usePlatformBrand } from '@/components/shared/brand-context'

const VARIABLE_CHIPS = [
  'task_title',
  'task_description',
  'task_url',
  'client_name',
  'client_first_name',
  'agency_name',
] as const

interface ExistingTemplate {
  id: string
  name: string
  description: string | null
  subject: string
  bodyMarkdown: string
  enabled: boolean
}

interface Props {
  mode: 'create' | 'edit'
  template?: ExistingTemplate
}

export function EmailTemplateEditor({ mode, template }: Props) {
  const router = useRouter()
  const { houseName } = usePlatformBrand()
  const [name, setName] = useState(template?.name ?? '')
  const [description, setDescription] = useState(template?.description ?? '')
  const [subject, setSubject] = useState(template?.subject ?? '')
  const [body, setBody] = useState(template?.bodyMarkdown ?? '')
  const [enabled, setEnabled] = useState(template?.enabled ?? true)
  const [pending, startTransition] = useTransition()

  const [previewHtml, setPreviewHtml] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const previewSeq = useRef(0)
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!subject.trim() || !body.trim()) {
      setPreviewHtml(null)
      return
    }
    const seq = ++previewSeq.current
    setPreviewLoading(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/email-templates/preview-synthetic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subject: substituteSynthetic(subject, houseName),
            bodyMarkdown: substituteSynthetic(body, houseName),
          }),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as { html: string }
        if (seq === previewSeq.current) setPreviewHtml(data.html)
      } catch (err) {
        if (seq === previewSeq.current) {
          setPreviewHtml(
            `<div style="padding:24px;color:#9ca3af;font:13px sans-serif">Preview failed: ${
              err instanceof Error ? err.message : 'unknown error'
            }</div>`,
          )
        }
      } finally {
        if (seq === previewSeq.current) setPreviewLoading(false)
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [subject, body, houseName])

  function insertVariable(varName: string) {
    const ta = bodyRef.current
    if (!ta) return
    const before = body.slice(0, ta.selectionStart)
    const after = body.slice(ta.selectionEnd)
    const token = `{{${varName}}}`
    setBody(before + token + after)
    requestAnimationFrame(() => {
      ta.focus()
      const pos = before.length + token.length
      ta.setSelectionRange(pos, pos)
    })
  }

  function handleSubmit() {
    startTransition(async () => {
      try {
        const input = {
          name,
          description: description || null,
          subject,
          bodyMarkdown: body,
          enabled,
        }
        if (mode === 'edit' && template) {
          await updateEmailTemplate(template.id, input)
          toast.success('Template updated')
        } else {
          await createEmailTemplate(input)
          toast.success('Template created')
        }
        router.push('/templates?tab=email')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Save failed')
      }
    })
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="name">Name</Label>
          <Input
            id="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Blog post published"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="description">Description</Label>
          <Input
            id="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Use when a blog post goes live on the client's site"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="subject">Subject</Label>
          <Input
            id="subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="{{task_title}} is now live"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="body">Body (markdown)</Label>
          <Textarea
            id="body"
            ref={bodyRef}
            rows={14}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="font-mono text-[12.5px] leading-relaxed"
            placeholder={"Hi {{client_first_name}},\n\nWe just published {{task_title}}..."}
          />
          <div className="flex flex-wrap gap-1.5 pt-1">
            <span className="text-[11px] text-muted-foreground self-center">Insert:</span>
            {VARIABLE_CHIPS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => insertVariable(v)}
                className="text-[11px] px-2 py-0.5 rounded-full bg-muted hover:bg-muted/70 font-mono"
              >
                {v}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            id="enabled"
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <Label htmlFor="enabled" className="cursor-pointer">
            Enabled — members can pick this template
          </Label>
        </div>
        <div className="flex gap-2 pt-2">
          <Button variant="ghost" onClick={() => router.push('/templates?tab=email')}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={pending}>
            {pending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            {mode === 'edit' ? 'Save changes' : 'Create template'}
          </Button>
        </div>
      </div>

      <div className="space-y-2">
        <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
          Live preview (synthetic data)
        </Label>
        <div className="rounded-md border border-border/60 overflow-hidden bg-background min-h-[480px]">
          {previewLoading && !previewHtml && (
            <div className="flex items-center justify-center py-16 gap-2 text-muted-foreground text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              Rendering...
            </div>
          )}
          {previewHtml && (
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={previewHtml}
              className="w-full bg-white"
              style={{ height: 600, border: 'none' }}
            />
          )}
          {!previewHtml && !previewLoading && (
            <div className="py-16 px-4 text-center text-[12px] text-muted-foreground">
              Fill subject + body to see a preview.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const SYNTHETIC: Record<string, string> = {
  task_title: 'Sample task',
  task_description: 'A short description of what was done.',
  task_url: 'https://example.com/projects/sample/tasks/sample',
  client_name: 'Acme Co',
  client_first_name: 'Sam',
}

function substituteSynthetic(s: string, agencyName: string): string {
  const values: Record<string, string> = { ...SYNTHETIC, agency_name: agencyName }
  return s.replace(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g, (m, varName: string) =>
    Object.prototype.hasOwnProperty.call(values, varName) ? values[varName]! : m,
  )
}
