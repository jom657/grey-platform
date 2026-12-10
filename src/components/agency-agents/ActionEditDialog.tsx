'use client'

// Edit an agent action before approving it (W3 Task 7): one input per edit field of the kind
// (ACTION_EDIT_FIELDS), checked as staff type with the same payload rules the server uses
// (parseActionPayload, stored mode), then saved through editAgentAction with the version the card
// showed. The server checks everything again; its refusals are shown exactly as returned.
import { useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { editAgentAction } from '@/actions/agency-agent-work'
import { ACTION_EDIT_FIELDS, parseActionPayload, type EditField } from '@/lib/agency-agents/actions/kinds'
import { CHANNEL_LABELS, CTA_LABELS } from '@/lib/agency-agents/actions/preview'
import type { ActionView } from '@/lib/agency-agents/chat-read'
import { ACTION_KIND_LABELS, applyEdit, editValues, type EditValues } from './action-state'

const FAILED = 'Something went wrong. Please try again.'
const NO_BUTTON = '__none'
const RIGHT_AWAY = 'No time set: it goes out as soon as it is approved.'

export function ActionEditDialog({
  action,
  open,
  onOpenChange,
  onSaved,
}: {
  action: ActionView
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const fields = ACTION_EDIT_FIELDS[action.actionKind]
  const [values, setValues] = useState<EditValues>(() => editValues(action.actionKind, action.payload))
  const [saving, setSaving] = useState(false)

  const payload = useMemo(() => applyEdit(action.actionKind, action.payload, values), [action.actionKind, action.payload, values])
  // The same rules the server applies (schedule window included), so most mistakes show before saving.
  const check = useMemo(() => parseActionPayload(action.actionKind, payload, new Date(), { stored: true }), [action.actionKind, payload])
  const hasTime = fields.some((f) => f.input === 'datetime')
  const set = (key: string, v: string | string[]) => setValues((prev) => ({ ...prev, [key]: v }))

  async function save() {
    if (!check.ok) return
    setSaving(true)
    try {
      const res = await editAgentAction(action.id, payload, action.version)
      if (res.ok) {
        toast.success('Changes saved')
        onOpenChange(false)
        onSaved()
      } else toast.error(res.error)
    } catch {
      toast.error(FAILED)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit {ACTION_KIND_LABELS[action.actionKind].toLowerCase()}</DialogTitle>
          <DialogDescription>{action.clientName}. Nothing goes out until you approve it.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {fields.map((f) => (
            <FieldInput key={f.key} field={f} value={values[f.key]} onChange={(v) => set(f.key, v)} disabled={saving} />
          ))}
          {hasTime && !payload.scheduledFor && <p className="text-xs text-muted-foreground">{RIGHT_AWAY}</p>}
          {!check.ok && (
            <p role="alert" className="rounded-xl bg-[var(--bad-soft)] px-3 py-2 text-xs text-bad">
              {check.error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} disabled={saving || !check.ok}>
            {saving && <Loader2 className="animate-spin" />} Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FieldInput({
  field,
  value,
  onChange,
  disabled,
}: {
  field: EditField
  value: string | string[] | undefined
  onChange: (v: string | string[]) => void
  disabled: boolean
}) {
  const id = `action-edit-${field.key}`
  const text = typeof value === 'string' ? value : ''

  if (field.input === 'channels') {
    const picked = Array.isArray(value) ? value : []
    return (
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-foreground">{field.label}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {(field.options ?? []).map((c) => (
            <label key={c} className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox
                checked={picked.includes(c)}
                disabled={disabled}
                onCheckedChange={(on) => onChange(on === true ? [...picked.filter((x) => x !== c), c] : picked.filter((x) => x !== c))}
              />
              {CHANNEL_LABELS[c] ?? c}
            </label>
          ))}
        </div>
      </fieldset>
    )
  }

  if (field.input === 'select') {
    return (
      <div className="space-y-1.5">
        <Label htmlFor={id}>{field.label}</Label>
        <Select value={text || NO_BUTTON} onValueChange={(v) => onChange(v === NO_BUTTON ? '' : v)} disabled={disabled}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_BUTTON}>None</SelectItem>
            {(field.options ?? []).map((o) => (
              <SelectItem key={o} value={o}>
                {CTA_LABELS[o] ?? o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{field.label}</Label>
      {field.input === 'textarea' ? (
        <Textarea id={id} value={text} onChange={(e) => onChange(e.target.value)} disabled={disabled} rows={6} className="max-h-80" />
      ) : (
        <Input
          id={id}
          type={field.input === 'datetime' ? 'datetime-local' : field.input === 'url' ? 'url' : 'text'}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          placeholder={field.input === 'url' ? 'https://' : undefined}
        />
      )}
    </div>
  )
}
