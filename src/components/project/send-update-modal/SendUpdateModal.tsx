'use client'

import { useState, useEffect, useMemo, useRef, useTransition } from 'react'
import { toast } from 'sonner'
import { Loader2, Send, X, Plus, Eye, EyeOff } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  draftClientUpdate,
  sendClientUpdate,
  getProjectAttachmentMetadata,
  listProjectAttachments,
} from '@/actions/agents/project-invocation'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type {
  DraftPayload,
  TaskBreakdownEntry,
  AttachmentRef,
  AttachmentMode,
} from '@/lib/agents/client-updates/types'

interface AttachmentMeta {
  id: string
  filename: string
  mimeType: string
  size: number
  url: string | null
  taskId: string
  taskTitle: string
}

const MAX_GMAIL_ATTACH_BYTES = 25 * 1024 * 1024
const formatSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  clientName: string
  contactEmail: string
  defaultCcEmails: string[]
}

export function SendUpdateModal({
  open,
  onOpenChange,
  projectId,
  clientName,
  contactEmail,
  defaultCcEmails,
}: Props) {
  const [loading, setLoading] = useState(false)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [links, setLinks] = useState<{ label: string; url: string }[]>([])
  const [taskBreakdown, setTaskBreakdown] = useState<TaskBreakdownEntry[]>([])
  const [includedTaskIds, setIncludedTaskIds] = useState<Set<string>>(new Set())
  const [skillsUsed, setSkillsUsed] = useState<string[]>([])
  const [ccEmails, setCcEmails] = useState<string[]>(defaultCcEmails)
  const [newCc, setNewCc] = useState('')
  const [pending, startTransition] = useTransition()
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewHtml, setPreviewHtml] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const previewSeq = useRef(0)
  // Attachments: full metadata for what the composer suggested + state for
  // include/mode per attachment id. Picker dialog adds to this from the
  // full project attachment list.
  const [attachments, setAttachments] = useState<Map<string, AttachmentMeta>>(
    new Map(),
  )
  const [attachmentMode, setAttachmentMode] = useState<Map<string, AttachmentMode>>(
    new Map(),
  )
  const [attachmentIncluded, setAttachmentIncluded] = useState<Set<string>>(new Set())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [allProjectAttachments, setAllProjectAttachments] = useState<AttachmentMeta[]>([])
  const [pickerLoading, setPickerLoading] = useState(false)

  useEffect(() => {
    if (!open) return
    setLoading(true)
    setDraftError(null)
    draftClientUpdate(projectId)
      .then(async (draft: DraftPayload) => {
        setSubject(draft.subject)
        setBody(draft.bodyMarkdown)
        setLinks(draft.links)
        setTaskBreakdown(draft.taskBreakdown)
        setIncludedTaskIds(
          new Set(
            draft.taskBreakdown
              .filter((t) => t.category !== 'skip')
              .map((t) => t.taskId)
          )
        )
        setSkillsUsed(draft.skillsUsed)
        // Hydrate metadata for the composer's suggested attachments
        if (draft.suggestedAttachmentIds.length > 0) {
          try {
            const meta = await getProjectAttachmentMetadata(
              projectId,
              draft.suggestedAttachmentIds,
            )
            const map = new Map<string, AttachmentMeta>()
            const mode = new Map<string, AttachmentMode>()
            const included = new Set<string>()
            for (const m of meta) {
              map.set(m.id, m)
              mode.set(m.id, 'inline')
              included.add(m.id)
            }
            setAttachments(map)
            setAttachmentMode(mode)
            setAttachmentIncluded(included)
          } catch {
            // Non-fatal; member can still send without attachments
          }
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Failed to draft update'
        setDraftError(msg)
        toast.error(msg)
      })
      .finally(() => setLoading(false))
  }, [open, projectId])

  // Build the preview payload from current modal state. Memo so the debounce
  // dependency is stable; serialize once so the effect compares strings.
  const previewPayload = useMemo(() => {
    const includedNonSkip = taskBreakdown
      .filter((t) => includedTaskIds.has(t.taskId) && t.category !== 'skip')
      .map((t) => ({
        taskId: t.taskId,
        taskTitle: t.taskTitle,
        category: t.category as 'completed' | 'ongoing' | 'issue',
        columnName: t.columnName,
        subtasksDone: t.subtasksDone,
        subtasksTotal: t.subtasksTotal,
        completedSubtaskTitles: t.completedSubtaskTitles,
      }))
    const inlineAttachmentIds = Array.from(attachmentIncluded).filter(
      (id) => (attachmentMode.get(id) ?? 'inline') === 'inline',
    )
    return {
      projectId,
      subject,
      bodyMarkdown: body,
      links: links.filter((l) => l.label.trim() && l.url.trim()),
      inlineAttachmentIds,
      taskBreakdown: includedNonSkip,
    }
  }, [projectId, subject, body, links, taskBreakdown, includedTaskIds, attachmentIncluded, attachmentMode])

  // Debounced preview fetch — only fires while the preview pane is open.
  useEffect(() => {
    if (!previewOpen || loading || draftError) return
    if (!subject.trim() || !body.trim() || previewPayload.taskBreakdown.length === 0) {
      setPreviewHtml(null)
      return
    }
    const seq = ++previewSeq.current
    setPreviewLoading(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/agents/client-updates/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(previewPayload),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as { html: string }
        if (seq === previewSeq.current) {
          setPreviewHtml(data.html)
        }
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
  }, [previewOpen, loading, draftError, subject, body, previewPayload])

  function toggleTask(taskId: string) {
    setIncludedTaskIds((prev) => {
      const next = new Set(prev)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }

  function addLink() {
    setLinks((prev) => [...prev, { label: '', url: '' }])
  }
  function updateLink(i: number, field: 'label' | 'url', value: string) {
    setLinks((prev) => prev.map((l, idx) => (idx === i ? { ...l, [field]: value } : l)))
  }
  function removeLink(i: number) {
    setLinks((prev) => prev.filter((_, idx) => idx !== i))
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

  function handleSend() {
    const includedTasks = taskBreakdown
      .filter((t) => includedTaskIds.has(t.taskId) && t.category !== 'skip')
      .map((t) => ({
        taskId: t.taskId,
        taskTitle: t.taskTitle,
        category: t.category as 'completed' | 'ongoing' | 'issue',
        columnName: t.columnName,
        subtasksDone: t.subtasksDone,
        subtasksTotal: t.subtasksTotal,
        completedSubtaskTitles: t.completedSubtaskTitles,
      }))

    if (!subject.trim()) {
      toast.error('Subject is required')
      return
    }
    if (!body.trim()) {
      toast.error('Body is required')
      return
    }
    if (includedTasks.length === 0) {
      toast.error('Include at least one task')
      return
    }

    const filteredLinks = links.filter((l) => l.label.trim() && l.url.trim())
    const attachmentRefs: AttachmentRef[] = Array.from(attachmentIncluded).map((id) => ({
      attachmentId: id,
      mode: attachmentMode.get(id) ?? 'inline',
    }))
    const cleanCc = ccEmails.filter((e) => e.includes('@'))

    startTransition(async () => {
      try {
        await sendClientUpdate({
          projectId,
          subject: subject.trim(),
          bodyMarkdown: body,
          links: filteredLinks,
          attachmentRefs,
          ccEmails: cleanCc,
          taskBreakdown: includedTasks,
          scopeSince: null,
          skillsUsed,
        })
        toast.success(`Update sent to ${contactEmail}`)
        onOpenChange(false)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Send failed')
      }
    })
  }

  const completedTasks = taskBreakdown.filter((t) => t.category === 'completed')
  const ongoingTasks = taskBreakdown.filter((t) => t.category === 'ongoing')
  const issueTasks = taskBreakdown.filter((t) => t.category === 'issue')
  const skippedTasks = taskBreakdown.filter((t) => t.category === 'skip')
  const includedCount = taskBreakdown.filter(
    (t) => includedTaskIds.has(t.taskId) && t.category !== 'skip'
  ).length

  // File-attachment size total — only counts attachments in 'file' mode.
  const fileAttachSize = Array.from(attachmentIncluded).reduce((sum, id) => {
    if ((attachmentMode.get(id) ?? 'inline') !== 'file') return sum
    return sum + (attachments.get(id)?.size ?? 0)
  }, 0)
  const overSizeLimit = fileAttachSize > MAX_GMAIL_ATTACH_BYTES

  function toggleAttachment(id: string) {
    setAttachmentIncluded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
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
  async function openPicker() {
    setPickerOpen(true)
    if (allProjectAttachments.length > 0) return
    setPickerLoading(true)
    try {
      const list = await listProjectAttachments(projectId)
      setAllProjectAttachments(list)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load attachments')
    } finally {
      setPickerLoading(false)
    }
  }
  function addFromPicker(meta: AttachmentMeta) {
    setAttachments((prev) => {
      if (prev.has(meta.id)) return prev
      const next = new Map(prev)
      next.set(meta.id, meta)
      return next
    })
    setAttachmentMode((prev) => {
      if (prev.has(meta.id)) return prev
      const next = new Map(prev)
      next.set(meta.id, 'inline')
      return next
    })
    setAttachmentIncluded((prev) => {
      const next = new Set(prev)
      next.add(meta.id)
      return next
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="!max-w-4xl w-[95vw] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Send className="h-4 w-4" />
            Send Client Update — {clientName}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-16 gap-2 text-muted-foreground text-sm">
            <Loader2 className="h-4 w-4 animate-spin" />
            Drafting update...
          </div>
        ) : draftError ? (
          <div className="p-4 rounded-md bg-rose-500/10 ring-1 ring-rose-500/20 text-sm text-rose-600">
            {draftError}
          </div>
        ) : (
          <div className="space-y-5">
            {/* Recipients */}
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
                      <button
                        type="button"
                        onClick={() => removeCc(cc)}
                        className="hover:text-rose-500"
                      >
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
            </div>

            {/* Tasks included */}
            <div className="space-y-2">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Tasks included ({includedCount} of {taskBreakdown.length - skippedTasks.length})
              </Label>
              <div className="rounded-md border border-border/60 divide-y divide-border/50">
                {completedTasks.length > 0 && (
                  <CategorySection
                    icon="✅"
                    label="Completed"
                    tasks={completedTasks}
                    includedTaskIds={includedTaskIds}
                    onToggle={toggleTask}
                  />
                )}
                {ongoingTasks.length > 0 && (
                  <CategorySection
                    icon="🔧"
                    label="In Progress"
                    tasks={ongoingTasks}
                    includedTaskIds={includedTaskIds}
                    onToggle={toggleTask}
                    showSubtasks
                  />
                )}
                {issueTasks.length > 0 && (
                  <CategorySection
                    icon="⚠️"
                    label="Issues"
                    tasks={issueTasks}
                    includedTaskIds={includedTaskIds}
                    onToggle={toggleTask}
                  />
                )}
                {skippedTasks.length > 0 && (
                  <details className="px-3 py-2">
                    <summary className="text-[12px] text-muted-foreground cursor-pointer">
                      Show planned/skipped ({skippedTasks.length})
                    </summary>
                    <ul className="mt-2 space-y-1">
                      {skippedTasks.map((t) => (
                        <li key={t.taskId} className="text-[12px] text-muted-foreground">
                          {t.taskTitle}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </div>

            {/* Subject + Body */}
            <div className="space-y-2">
              <Label htmlFor="subject" className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Subject
              </Label>
              <Input
                id="subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="body" className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Body (markdown)
              </Label>
              <Textarea
                id="body"
                rows={10}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="font-mono text-[12.5px] leading-relaxed"
              />
            </div>

            {/* Links */}
            <div className="space-y-2">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Links (CTA buttons in email)
              </Label>
              <div className="space-y-1.5">
                {links.map((l, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <Input
                      placeholder="Label"
                      value={l.label}
                      onChange={(e) => updateLink(i, 'label', e.target.value)}
                      className="flex-1"
                    />
                    <Input
                      placeholder="https://..."
                      value={l.url}
                      onChange={(e) => updateLink(i, 'url', e.target.value)}
                      className="flex-[2] font-mono text-[12px]"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeLink(i)}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={addLink}
                  className="gap-1"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add link
                </Button>
              </div>
            </div>

            {/* Attachments */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Attachments
                </Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={openPicker}
                  className="gap-1 h-7 text-[12px]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  From project
                </Button>
              </div>
              {attachments.size === 0 ? (
                <p className="text-[12px] text-muted-foreground">
                  No attachments. Click "From project" to add files from any task.
                </p>
              ) : (
                <div className="rounded-md border border-border/60 divide-y divide-border/50">
                  {Array.from(attachments.values()).map((a) => {
                    const included = attachmentIncluded.has(a.id)
                    const mode = attachmentMode.get(a.id) ?? 'inline'
                    const isImage = a.mimeType.startsWith('image/')
                    return (
                      <div
                        key={a.id}
                        className="flex items-center gap-2 px-3 py-2"
                      >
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
                            {formatSize(a.size)} · from "{a.taskTitle}"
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
              )}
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

            {/* Live preview */}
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
                      style={{ height: 520, border: 'none' }}
                    />
                  )}
                  {!previewHtml && !previewLoading && (
                    <div className="py-12 px-4 text-center text-[12px] text-muted-foreground">
                      Add a subject, body, and at least one task to see a preview.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-border/60">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={handleSend}
            disabled={pending || loading || !!draftError || overSizeLimit}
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

      {/* Attachment picker dialog (nested) */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add attachments from project</DialogTitle>
          </DialogHeader>
          {pickerLoading ? (
            <div className="flex items-center justify-center py-12 gap-2 text-muted-foreground text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading...
            </div>
          ) : allProjectAttachments.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No attachments on any task in this project.
            </p>
          ) : (
            <ul className="divide-y divide-border/50 -mx-3">
              {allProjectAttachments.map((a) => {
                const already = attachments.has(a.id)
                return (
                  <li key={a.id} className="px-3 py-2 flex items-center gap-3">
                    <div className="text-base shrink-0" aria-hidden>
                      {a.mimeType.startsWith('image/') ? '🖼️' : '📎'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] truncate">{a.filename}</p>
                      <p className="text-[10.5px] text-muted-foreground tabular-nums">
                        {formatSize(a.size)} · from "{a.taskTitle}"
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant={already ? 'ghost' : 'default'}
                      size="sm"
                      disabled={already}
                      onClick={() => addFromPicker(a)}
                    >
                      {already ? 'Added' : 'Add'}
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
          <div className="flex justify-end pt-3 border-t">
            <Button variant="ghost" onClick={() => setPickerOpen(false)}>
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  )
}

function CategorySection({
  icon,
  label,
  tasks,
  includedTaskIds,
  onToggle,
  showSubtasks,
}: {
  icon: string
  label: string
  tasks: TaskBreakdownEntry[]
  includedTaskIds: Set<string>
  onToggle: (taskId: string) => void
  showSubtasks?: boolean
}) {
  return (
    <div className="px-3 py-2">
      <p className="text-[11px] font-semibold text-foreground/80 mb-1.5">
        {icon} {label} ({tasks.length})
      </p>
      <ul className="space-y-1">
        {tasks.map((t) => (
          <li key={t.taskId} className="text-[13px]">
            <label className="flex items-start gap-2 cursor-pointer hover:bg-muted/30 rounded px-1 py-0.5">
              <input
                type="checkbox"
                checked={includedTaskIds.has(t.taskId)}
                onChange={() => onToggle(t.taskId)}
                className="mt-1"
              />
              <div className="flex-1 min-w-0">
                <span>{t.taskTitle}</span>
                {showSubtasks && t.subtasksTotal > 0 && (
                  <span className="text-muted-foreground ml-1.5">
                    — {t.subtasksDone} of {t.subtasksTotal} steps done
                  </span>
                )}
                {showSubtasks && t.completedSubtaskTitles.length > 0 && (
                  <ul className="mt-0.5 ml-4 space-y-0.5">
                    {t.completedSubtaskTitles.map((sub, j) => (
                      <li
                        key={j}
                        className="text-[11.5px] text-muted-foreground"
                      >
                        ✓ {sub}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}
