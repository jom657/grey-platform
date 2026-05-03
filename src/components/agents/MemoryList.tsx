'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Trash2, Plus, Eye, EyeOff, Brain, Pencil, Check, X } from 'lucide-react'
import { createMemory, toggleMemory, deleteMemory, updateMemory } from '@/actions/agents/memories'
import type { AgentMemory } from '@/types/agents'

const TYPE_CONFIG: Record<string, { label: string; chip: string }> = {
  PREFERENCE: { label: 'Preference', chip: 'bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25' },
  CORRECTION: { label: 'Correction', chip: 'bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25' },
  FACT:       { label: 'Fact',       chip: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25' },
  STYLE_RULE: { label: 'Style Rule', chip: 'bg-primary/12 text-primary ring-primary/25' },
  FORBIDDEN:  { label: 'Forbidden',  chip: 'bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25' },
}

interface Props {
  clientId: string
  initialMemories: AgentMemory[]
}

export function MemoryList({ clientId, initialMemories }: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [newContent, setNewContent] = useState('')
  const [newType, setNewType] = useState<string>('FACT')
  const [adding, setAdding] = useState(false)

  const handleAdd = async () => {
    if (!newContent.trim()) return
    setAdding(true)
    try {
      const result = await createMemory({
        clientId,
        memoryType: newType as AgentMemory['memoryType'],
        content: newContent.trim(),
        confidence: 1.0,
      })
      if ('error' in result) {
        toast.error(result.error as string)
        return
      }
      toast.success('Memory added')
      setNewContent('')
      router.refresh()
    } finally {
      setAdding(false)
    }
  }

  const handleToggle = (id: string) => {
    startTransition(async () => {
      await toggleMemory(id)
      router.refresh()
    })
  }

  const handleDelete = (id: string) => {
    startTransition(async () => {
      await deleteMemory(id)
      toast.success('Memory deleted')
      router.refresh()
    })
  }

  const active = initialMemories.filter((m) => m.active)
  const inactive = initialMemories.filter((m) => !m.active)

  return (
    <div className="space-y-3">
      {/* Add new memory row */}
      <div className="relative isolate flex gap-2 p-3 rounded-xl ring-1 ring-inset ring-border/60 bg-gradient-to-b from-rose-500/[0.04] via-muted/30 to-muted/30 dark:from-rose-500/[0.06] dark:via-card/40 dark:to-card/40">
        <Select value={newType} onValueChange={setNewType}>
          <SelectTrigger className="h-8 w-32 shrink-0 text-xs bg-card border-border/70">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(TYPE_CONFIG).map(([key, { label }]) => (
              <SelectItem key={key} value={key} className="text-xs">
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Input
          value={newContent}
          onChange={(e) => setNewContent(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
          placeholder="Add a memory…"
          className="h-8 flex-1 text-xs"
        />

        <Button
          size="sm"
          onClick={handleAdd}
          disabled={adding || !newContent.trim()}
          className="h-8 w-8 p-0 shrink-0 rounded-lg"
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Active memories */}
      {active.length > 0 && (
        <div className="space-y-1.5">
          {active.map((m) => (
            <MemoryRow
              key={m.id}
              memory={m}
              onToggle={handleToggle}
              onDelete={handleDelete}
              onSaved={() => router.refresh()}
              disabled={isPending}
            />
          ))}
        </div>
      )}

      {/* Inactive memories */}
      {inactive.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground/70 pt-2 pb-0.5 px-1">
            Disabled
          </p>
          {inactive.map((m) => (
            <MemoryRow
              key={m.id}
              memory={m}
              onToggle={handleToggle}
              onDelete={handleDelete}
              onSaved={() => router.refresh()}
              disabled={isPending}
            />
          ))}
        </div>
      )}

      {initialMemories.length === 0 && (
        <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-rose-500/12 text-rose-500 ring-1 ring-inset ring-rose-500/20">
            <Brain className="h-[18px] w-[18px]" />
          </div>
          <p className="text-xs text-muted-foreground max-w-xs">
            No memories yet. They&apos;re extracted automatically after each conversation.
          </p>
        </div>
      )}
    </div>
  )
}

function MemoryRow({
  memory,
  onToggle,
  onDelete,
  onSaved,
  disabled,
}: {
  memory: AgentMemory
  onToggle: (id: string) => void
  onDelete: (id: string) => void
  onSaved: () => void
  disabled: boolean
}) {
  const cfg = TYPE_CONFIG[memory.memoryType] ?? {
    label: memory.memoryType,
    chip: 'bg-muted/70 text-muted-foreground ring-border/60',
  }

  const [editing, setEditing] = useState(false)
  const [editContent, setEditContent] = useState(memory.content)
  const [editType, setEditType] = useState<string>(memory.memoryType)
  const [saving, setSaving] = useState(false)

  const startEdit = () => {
    setEditContent(memory.content)
    setEditType(memory.memoryType)
    setEditing(true)
  }

  const cancelEdit = () => setEditing(false)

  const saveEdit = async () => {
    if (!editContent.trim()) return
    setSaving(true)
    try {
      const result = await updateMemory(memory.id, {
        content: editContent.trim(),
        memoryType: editType as AgentMemory['memoryType'],
      })
      if (result && 'error' in result) {
        toast.error(result.error as string)
        return
      }
      toast.success('Memory updated')
      setEditing(false)
      onSaved()
    } finally {
      setSaving(false)
    }
  }

  if (editing) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-primary/8 border border-primary/25">
        {/* Type select */}
        <Select value={editType} onValueChange={setEditType}>
          <SelectTrigger className="h-7 w-28 shrink-0 text-[10px] bg-card border-border/70">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(TYPE_CONFIG).map(([key, { label }]) => (
              <SelectItem key={key} value={key} className="text-xs">{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Content input */}
        <Input
          value={editContent}
          onChange={(e) => setEditContent(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') saveEdit()
            if (e.key === 'Escape') cancelEdit()
          }}
          autoFocus
          className="h-7 flex-1 text-xs"
        />

        {/* Save */}
        <button
          onClick={saveEdit}
          disabled={saving || !editContent.trim()}
          className="h-6 w-6 flex items-center justify-center rounded-md text-emerald-500 hover:bg-emerald-500/10 disabled:opacity-40 transition-colors"
          title="Save"
        >
          <Check className="h-3.5 w-3.5" />
        </button>

        {/* Cancel */}
        <button
          onClick={cancelEdit}
          className="h-6 w-6 flex items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          title="Cancel"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    )
  }

  return (
    <div
      className={`group/row relative flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all ring-1 ring-inset ring-border/60 bg-muted/30 dark:bg-card/40 hover:ring-rose-500/30 hover:bg-rose-500/[0.03] dark:hover:bg-rose-500/[0.05] ${
        memory.active ? '' : 'opacity-50'
      }`}
    >
      {/* Type badge */}
      <span
        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ring-1 ring-inset ${cfg.chip}`}
      >
        {cfg.label}
      </span>

      {/* Content */}
      <span className={`flex-1 text-[12.5px] leading-snug min-w-0 ${memory.active ? 'text-foreground/90' : 'text-muted-foreground'}`}>
        {memory.content}
      </span>

      {/* Confidence badge */}
      {memory.confidence < 1 && (
        <span className="text-[10px] tabular-nums px-1.5 py-0.5 rounded-full shrink-0 bg-muted/85 dark:bg-card/40 text-muted-foreground ring-1 ring-inset ring-border/60">
          {Math.round(memory.confidence * 100)}%
        </span>
      )}

      {/* Actions — visible on row hover */}
      <div className="flex gap-0.5 shrink-0 opacity-0 group-hover/row:opacity-100 transition-opacity">
        {/* Edit */}
        <button
          className="h-6 w-6 flex items-center justify-center rounded-md text-muted-foreground hover:bg-primary/12 hover:text-primary transition-colors"
          onClick={startEdit}
          disabled={disabled}
          title="Edit"
        >
          <Pencil className="h-3 w-3" />
        </button>

        {/* Toggle active */}
        <button
          className="h-6 w-6 flex items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          onClick={() => onToggle(memory.id)}
          disabled={disabled}
          title={memory.active ? 'Disable' : 'Enable'}
        >
          {memory.active ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
        </button>

        {/* Delete */}
        <button
          className="h-6 w-6 flex items-center justify-center rounded-md text-rose-500/60 hover:bg-rose-500/12 hover:text-rose-500 transition-colors"
          onClick={() => onDelete(memory.id)}
          disabled={disabled}
          title="Delete"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
