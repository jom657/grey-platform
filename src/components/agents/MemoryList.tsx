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

const TYPE_CONFIG: Record<string, { label: string; bg: string; color: string; dot: string }> = {
  PREFERENCE: { label: 'Preference', bg: 'rgba(59,130,246,0.12)', color: '#93c5fd', dot: '#3b82f6' },
  CORRECTION:  { label: 'Correction', bg: 'rgba(249,115,22,0.12)',  color: '#fdba74', dot: '#f97316' },
  FACT:        { label: 'Fact',       bg: 'rgba(16,185,129,0.12)', color: '#6ee7b7', dot: '#10b981' },
  STYLE_RULE:  { label: 'Style Rule', bg: 'rgba(139,92,246,0.12)', color: '#c4b5fd', dot: '#8b5cf6' },
  FORBIDDEN:   { label: 'Forbidden',  bg: 'rgba(239,68,68,0.12)',  color: '#fca5a5', dot: '#ef4444' },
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
      <div
        className="flex gap-2 p-3 rounded-xl"
        style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)' }}
      >
        <Select value={newType} onValueChange={setNewType}>
          <SelectTrigger
            className="h-8 w-32 shrink-0 text-xs border-0 focus:ring-0"
            style={{ background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.7)' }}
          >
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
          className="h-8 flex-1 text-xs border-0 focus-visible:ring-0 bg-transparent placeholder:text-white/20"
          style={{ color: 'rgba(255,255,255,0.8)' }}
        />

        <Button
          size="sm"
          onClick={handleAdd}
          disabled={adding || !newContent.trim()}
          className="h-8 w-8 p-0 shrink-0"
          style={{
            background: newContent.trim() ? 'rgba(124,58,237,0.25)' : 'rgba(255,255,255,0.04)',
            border: `1px solid ${newContent.trim() ? 'rgba(124,58,237,0.4)' : 'rgba(255,255,255,0.08)'}`,
            color: newContent.trim() ? '#c4b5fd' : 'rgba(255,255,255,0.2)',
          }}
        >
          <Plus className="w-3.5 h-3.5" />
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
          <p className="text-[10px] font-semibold uppercase tracking-wider text-white/20 pt-2 pb-0.5 px-1">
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
          <Brain className="w-6 h-6 text-white/10" />
          <p className="text-xs text-white/25">
            No memories yet. They are extracted automatically after each conversation.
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
  const cfg = TYPE_CONFIG[memory.memoryType] ?? { label: memory.memoryType, bg: 'rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.5)', dot: '#fff' }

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
      <div
        className="flex items-center gap-2 px-3 py-2 rounded-xl"
        style={{
          background: 'rgba(124,58,237,0.06)',
          border: '1px solid rgba(124,58,237,0.2)',
        }}
      >
        {/* Type select */}
        <Select value={editType} onValueChange={setEditType}>
          <SelectTrigger
            className="h-7 w-28 shrink-0 text-[10px] border-0 focus:ring-0"
            style={{ background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.7)' }}
          >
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
          className="h-7 flex-1 text-xs border-0 focus-visible:ring-0 bg-transparent"
          style={{ color: 'rgba(255,255,255,0.85)' }}
        />

        {/* Save */}
        <button
          onClick={saveEdit}
          disabled={saving || !editContent.trim()}
          className="w-6 h-6 flex items-center justify-center rounded-md transition-colors"
          style={{ color: saving ? 'rgba(255,255,255,0.2)' : '#6ee7b7' }}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(16,185,129,0.12)')}
          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          title="Save"
        >
          <Check className="w-3.5 h-3.5" />
        </button>

        {/* Cancel */}
        <button
          onClick={cancelEdit}
          className="w-6 h-6 flex items-center justify-center rounded-md transition-colors"
          style={{ color: 'rgba(255,255,255,0.3)' }}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(255,255,255,0.06)')}
          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          title="Cancel"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    )
  }

  return (
    <div
      className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl group/row transition-opacity"
      style={{
        background: 'rgba(255,255,255,0.025)',
        border: '1px solid rgba(255,255,255,0.06)',
        opacity: memory.active ? 1 : 0.45,
      }}
    >
      {/* Type badge */}
      <span
        className="text-[10px] font-semibold px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap"
        style={{ background: cfg.bg, color: cfg.color }}
      >
        {cfg.label}
      </span>

      {/* Content */}
      <span
        className="flex-1 text-xs leading-snug min-w-0"
        style={{ color: memory.active ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.4)' }}
      >
        {memory.content}
      </span>

      {/* Confidence badge */}
      {memory.confidence < 1 && (
        <span
          className="text-[10px] px-1.5 py-0.5 rounded shrink-0"
          style={{ background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.3)' }}
        >
          {Math.round(memory.confidence * 100)}%
        </span>
      )}

      {/* Actions — visible on row hover */}
      <div className="flex gap-0.5 shrink-0 opacity-0 group-hover/row:opacity-100 transition-opacity">
        {/* Edit */}
        <button
          className="w-6 h-6 flex items-center justify-center rounded-md transition-colors"
          onClick={startEdit}
          disabled={disabled}
          title="Edit"
          style={{ color: 'rgba(255,255,255,0.25)' }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'rgba(124,58,237,0.15)'
            e.currentTarget.style.color = '#c4b5fd'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent'
            e.currentTarget.style.color = 'rgba(255,255,255,0.25)'
          }}
        >
          <Pencil className="w-3 h-3" />
        </button>

        {/* Toggle active */}
        <button
          className="w-6 h-6 flex items-center justify-center rounded-md transition-colors"
          onClick={() => onToggle(memory.id)}
          disabled={disabled}
          title={memory.active ? 'Disable' : 'Enable'}
          style={{ color: 'rgba(255,255,255,0.25)' }}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(255,255,255,0.06)')}
          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
        >
          {memory.active ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
        </button>

        {/* Delete */}
        <button
          className="w-6 h-6 flex items-center justify-center rounded-md transition-colors"
          onClick={() => onDelete(memory.id)}
          disabled={disabled}
          title="Delete"
          style={{ color: 'rgba(239,68,68,0.4)' }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'rgba(239,68,68,0.12)'
            e.currentTarget.style.color = '#f87171'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent'
            e.currentTarget.style.color = 'rgba(239,68,68,0.4)'
          }}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
}
