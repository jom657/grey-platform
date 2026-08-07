'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { getClientAiContext, updateClientAiContext } from '@/actions/clients'

export function AiContextModal({
  open,
  clientId,
  businessName,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  clientId: string | null
  businessName: string
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
}) {
  const [value, setValue] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open || !clientId) return
    let active = true
    const load = async () => {
      setLoading(true)
      try {
        const r = await getClientAiContext(clientId)
        if (active) setValue(r.aiContext ?? '')
      } catch {
        if (active) setValue('')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [open, clientId])

  const save = async () => {
    if (!clientId) return
    setSaving(true)
    const res = await updateClientAiContext(clientId, value)
    setSaving(false)
    if ('error' in res) {
      toast.error(res.error)
      return
    }
    toast.success('AI context saved')
    onSaved?.()
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>AI Context — {businessName}</DialogTitle>
          <DialogDescription>
            Brand voice, tone, and rules. Injected into every Claude Code skill run for this client.
          </DialogDescription>
        </DialogHeader>
        <textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={loading}
          rows={16}
          placeholder={'# Brand voice\n- Warm, local, no jargon\n\n## Key facts\n- ...'}
          className="w-full rounded-md border border-border/60 bg-background p-3 font-mono text-sm"
        />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || loading}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
