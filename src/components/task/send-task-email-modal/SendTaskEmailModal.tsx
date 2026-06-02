'use client'

import { useState, useEffect, useMemo, useRef, useTransition } from 'react'
import { toast } from 'sonner'
import { Loader2, Send, X, Eye, EyeOff } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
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
import { sendTaskEmail, type AttachmentMode, type AttachmentRef } from '@/actions/task-emails'
import { resolveTaskEmailTemplate, listEmailTemplates } from '@/actions/email-templates'

interface TaskAttachment {
  id: string
  filename: string
  mimeType: string
  size: number
}

interface TemplateOption {
  id: string
  name: string
  description: string | null
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
  clientName: string
  contactEmail: string
  defaultCcEmails: string[]
  defaultTemplateId: string | null
  attachments: TaskAttachment[]
}

const MAX_GMAIL_ATTACH_BYTES = 25 * 1024 * 1024
const formatSize = (b: number): string =>
  b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`

export function SendTaskEmailModal({
  open,
  onOpenChange,
  taskId,
  clientName,
  contactEmail,
  defaultCcEmails,
  defaultTemplateId,
  attachments,
}: Props) {
  const [templates, setTemplates] = useState<TemplateOption[]>([])
  const [templateId, setTemplateId] = useState<string | null>(defaultTemplateId)
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [edited, setEdited] = useState(false)
  const [resolveLoading, setResolveLoading] = useState(false)
  const [ccEmails, setCcEmails] = useState<string[]>(defaultCcEmails)
  const [newCc, setNewCc] = useState('')
  const [sendCopyToSender, setSendCopyToSender] = useState(false)
  const [attachmentIncluded, setAttachmentIncluded] = useState<Set<string>>(new Set())
  const [attachmentMode, setAttachmentMode] = useState<Map<string, AttachmentMode>>(new Map())
  const [pending, startTransition] = useTransition()

  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewHtml, setPreviewHtml] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const previewSeq = useRef(0)

  // Load enabled templates once when the modal opens.
  useEffect(() => {
    if (!open) return
    void (async () => {
      try {
        const list = await listEmailTemplates({ onlyEnabled: true })
        setTemplates(list.map((t) => ({ id: t.id, name: t.name, description: t.description })))
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to load templates')
      }
    })()
  }, [open])

  // Resolve subject/body whenever the picked template changes.
  useEffect(() => {
    if (!open || !templateId) return
    setResolveLoading(true)
    void (async () => {
      try {
        const r = await resolveTaskEmailTemplate(taskId, templateId)
        setSubject(r.subject)
        setBody(r.body)
        setEdited(false)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to resolve template')
      } finally {
        setResolveLoading(false)
      }
    })()
  }, [open, templateId, taskId])

  // Inline attachment IDs for preview.
  const inlineIds = useMemo(
    () =>
      Array.from(attachmentIncluded).filter(
        (id) => (attachmentMode.get(id) ?? 'inline') === 'inline',
      ),
    [attachmentIncluded, attachmentMode],
  )

  // Preview body — debounced 400 ms.
  useEffect(() => {
    if (!previewOpen) return
    if (!subject.trim() || !body.trim()) {
      setPreviewHtml(null)
      return
    }
    const seq = ++previewSeq.current
    setPreviewLoading(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/task-emails/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskId,
            subject,
            bodyMarkdown: body,
            inlineAttachmentIds: inlineIds,
          }),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as { html: string }
        if (seq === previewSeq.current) setPreviewHtml(data.html)
      } catch (err) {
        if (seq === previewSeq.current) {
          setPreviewHtml(
            `<div style="padding:24px;color:#9ca3af;font:13px sans-serif">Preview failed: ${
              err instanceof Error ? err.message : 'unknown'
            }</div>`,
          )
        }
      } finally {
        if (seq === previewSeq.current) setPreviewLoading(false)
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [previewOpen, subject, body, inlineIds, taskId])

  function pickTemplate(next: string) {
    if (edited && next !== templateId) {
      if (!confirm('Switching templates will replace your edits. Continue?')) return
    }
    setTemplateId(next)
  }

  function addCc() {
    const trimmed = newCc.trim()
    if (!trimmed || ccEmails.includes(trimmed)) return
    setCcEmails((prev) => [...prev, trimmed])
    setNewCc('')
  }
  function removeCc(email: string) {
    setCcEmails((prev) => prev.filter((e) => e !== email))
  }

  function toggleAttachment(id: string) {
    setAttachmentIncluded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setAttachmentMode((prev) => {
      if (prev.has(id)) return prev
      const next = new Map(prev)
      next.set(id, 'inline')
      return next
    })
  }
  function setMode(id: string, mode: AttachmentMode) {
    setAttachmentMode((prev) => {
      const next = new Map(prev)
      next.set(id, mode)
      return next
    })
  }

  const fileAttachSize = Array.from(attachmentIncluded).reduce((sum, id) => {
    if ((attachmentMode.get(id) ?? 'inline') !== 'file') return sum
    return sum + (attachments.find((a) => a.id === id)?.size ?? 0)
  }, 0)
  const overSizeLimit = fileAttachSize > MAX_GMAIL_ATTACH_BYTES

  function handleSend() {
    if (!templateId) return toast.error('Pick a template')
    if (!subject.trim()) return toast.error('Subject is required')
    if (!body.trim()) return toast.error('Body is required')

    const attachmentRefs: AttachmentRef[] = Array.from(attachmentIncluded).map((id) => ({
      attachmentId: id,
      mode: attachmentMode.get(id) ?? 'inline',
    }))

    startTransition(async () => {
      try {
        await sendTaskEmail({
          taskId,
          templateId,
          subject: subject.trim(),
          bodyMarkdown: body,
          ccEmails: ccEmails.filter((e) => e.includes('@')),
          sendCopyToSender,
          attachmentRefs,
        })
        toast.success(`Email sent to ${contactEmail}`)
        onOpenChange(false)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Send failed')
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="!max-w-3xl w-[95vw] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Send className="h-4 w-4" />
            Email client — {clientName}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          {/* Template picker */}
          <div className="space-y-2">
            <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Template
            </Label>
            <Select value={templateId ?? ''} onValueChange={pickTemplate}>
              <SelectTrigger>
                <SelectValue placeholder="Pick a template" />
              </SelectTrigger>
              <SelectContent>
                {templates.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    <div className="flex flex-col">
                      <span className="font-medium">{t.name}</span>
                      {t.description && (
                        <span className="text-[11px] text-muted-foreground">{t.description}</span>
                      )}
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {templates.length === 0 && (
              <p className="text-[11px] text-muted-foreground">
                No templates yet. Admins can create them at{' '}
                <a href="/templates?tab=email" className="underline">
                  /templates → Email
                </a>
                .
              </p>
            )}
          </div>

          {/* Recipient */}
          <div className="space-y-2">
            <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Recipient
            </Label>
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium">To:</span>
              <span className="text-foreground/80">{contactEmail}</span>
            </div>
            <div className="flex items-start gap-2 text-sm flex-wrap">
              <span className="font-medium pt-1.5">CC:</span>
              <div className="flex-1 flex flex-wrap gap-1.5 items-center">
                {ccEmails.map((cc) => (
                  <span
                    key={cc}
                    className="inline-flex items-center gap-1 text-[12px] px-2 py-0.5 rounded-full bg-muted/60 ring-1 ring-inset ring-border/60"
                  >
                    {cc}
                    <button type="button" onClick={() => removeCc(cc)} className="hover:text-rose-500">
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                <Input
                  type="email"
                  placeholder="add email"
                  value={newCc}
                  onChange={(e) => setNewCc(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addCc()
                    }
                  }}
                  onBlur={addCc}
                  className="w-44 h-7 text-[12px]"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={sendCopyToSender}
                onChange={(e) => setSendCopyToSender(e.target.checked)}
              />
              Send a copy to me
            </label>
          </div>

          {/* Subject */}
          <div className="space-y-2">
            <Label htmlFor="task-email-subject" className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Subject
            </Label>
            <Input
              id="task-email-subject"
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value)
                setEdited(true)
              }}
              disabled={resolveLoading || !templateId}
            />
          </div>

          {/* Body */}
          <div className="space-y-2">
            <Label htmlFor="task-email-body" className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Body (markdown)
            </Label>
            <Textarea
              id="task-email-body"
              rows={10}
              value={body}
              onChange={(e) => {
                setBody(e.target.value)
                setEdited(true)
              }}
              disabled={resolveLoading || !templateId}
              className="font-mono text-[12.5px] leading-relaxed"
            />
          </div>

          {/* Attachments */}
          {attachments.length > 0 && (
            <div className="space-y-2">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Attachments
              </Label>
              <div className="rounded-md border border-border/60 divide-y divide-border/50">
                {attachments.map((a) => {
                  const included = attachmentIncluded.has(a.id)
                  const mode = attachmentMode.get(a.id) ?? 'inline'
                  const isImage = a.mimeType.startsWith('image/')
                  return (
                    <div key={a.id} className="flex items-center gap-2 px-3 py-2">
                      <input
                        type="checkbox"
                        checked={included}
                        onChange={() => toggleAttachment(a.id)}
                        className="shrink-0"
                      />
                      <div className="text-base shrink-0" aria-hidden>
                        {isImage ? '🖼️' : '📎'}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] truncate">{a.filename}</p>
                        <p className="text-[10.5px] text-muted-foreground tabular-nums">
                          {formatSize(a.size)}
                        </p>
                      </div>
                      <Select
                        value={mode}
                        onValueChange={(v) => setMode(a.id, v as AttachmentMode)}
                        disabled={!included}
                      >
                        <SelectTrigger size="sm" className="w-32 text-[12px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="inline">Inline</SelectItem>
                          <SelectItem value="file">Attach file</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )
                })}
              </div>
              {fileAttachSize > 0 && (
                <p
                  className={
                    overSizeLimit
                      ? 'text-[11px] text-rose-500 tabular-nums'
                      : 'text-[11px] text-muted-foreground tabular-nums'
                  }
                >
                  Total attached: {formatSize(fileAttachSize)} / 25 MB Gmail limit
                  {overSizeLimit && ' — switch some to Inline to reduce'}
                </p>
              )}
            </div>
          )}

          {/* Preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Email preview
              </Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPreviewOpen((v) => !v)}
                className="gap-1.5 h-7 text-[12px]"
              >
                {previewOpen ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" />
                    Hide
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    Show
                  </>
                )}
              </Button>
            </div>
            {previewOpen && (
              <div className="rounded-md border border-border/60 overflow-hidden bg-background">
                {previewLoading && !previewHtml && (
                  <div className="flex items-center justify-center py-12 text-muted-foreground gap-2 text-sm">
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
                    style={{ height: 480, border: 'none' }}
                  />
                )}
                {!previewHtml && !previewLoading && (
                  <div className="py-12 px-4 text-center text-[12px] text-muted-foreground">
                    Pick a template to see a preview.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-border/60">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={handleSend}
            disabled={pending || !templateId || overSizeLimit}
            title={overSizeLimit ? 'Attached files exceed 25 MB' : undefined}
          >
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
                Sending...
              </>
            ) : (
              <>
                <Send className="h-4 w-4 mr-1.5" />
                Send
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
