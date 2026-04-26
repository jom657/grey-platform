'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Trash2, Plus, Eye, EyeOff } from 'lucide-react'
import { createMemory, toggleMemory, deleteMemory } from '@/actions/agents/memories'
import type { AgentMemory } from '@/types/agents'

const TYPE_LABELS: Record<string, { label: string; color: string }> = {
  PREFERENCE: { label: 'Preference', color: 'bg-blue-100 text-blue-800' },
  CORRECTION: { label: 'Correction', color: 'bg-orange-100 text-orange-800' },
  FACT: { label: 'Fact', color: 'bg-green-100 text-green-800' },
  STYLE_RULE: { label: 'Style Rule', color: 'bg-purple-100 text-purple-800' },
  FORBIDDEN: { label: 'Forbidden', color: 'bg-red-100 text-red-800' },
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
    <div className="space-y-4">
      {/* Add new memory */}
      <div className="flex gap-2 items-end">
        <div className="w-36 shrink-0">
          <Select value={newType} onValueChange={setNewType}>
            <SelectTrigger className="h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(TYPE_LABELS).map(([key, { label }]) => (
                <SelectItem key={key} value={key} className="text-xs">
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Input
          value={newContent}
          onChange={(e) => setNewContent(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
          placeholder="Add a memory…"
          className="h-9 text-sm"
        />
        <Button size="sm" onClick={handleAdd} disabled={adding || !newContent.trim()}>
          <Plus className="w-4 h-4" />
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
              disabled={isPending}
            />
          ))}
        </div>
      )}

      {/* Inactive memories */}
      {inactive.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground uppercase tracking-wide mt-4">Disabled</p>
          {inactive.map((m) => (
            <MemoryRow
              key={m.id}
              memory={m}
              onToggle={handleToggle}
              onDelete={handleDelete}
              disabled={isPending}
            />
          ))}
        </div>
      )}

      {initialMemories.length === 0 && (
        <p className="text-sm text-muted-foreground py-4 text-center">
          No memories yet. They are extracted automatically after each conversation.
        </p>
      )}
    </div>
  )
}

function MemoryRow({
  memory,
  onToggle,
  onDelete,
  disabled,
}: {
  memory: AgentMemory
  onToggle: (id: string) => void
  onDelete: (id: string) => void
  disabled: boolean
}) {
  const typeInfo = TYPE_LABELS[memory.memoryType] ?? { label: memory.memoryType, color: '' }

  return (
    <div
      className={`flex items-start gap-2 p-2.5 rounded-lg border text-sm transition-opacity ${
        memory.active ? '' : 'opacity-50'
      }`}
    >
      <span
        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 mt-0.5 ${typeInfo.color}`}
      >
        {typeInfo.label}
      </span>
      <span className="flex-1 leading-snug">{memory.content}</span>
      <div className="flex gap-1 shrink-0">
        {memory.confidence < 1 && (
          <Badge variant="outline" className="text-[10px] px-1 py-0">
            {Math.round(memory.confidence * 100)}%
          </Badge>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6"
          onClick={() => onToggle(memory.id)}
          disabled={disabled}
          title={memory.active ? 'Disable' : 'Enable'}
        >
          {memory.active ? (
            <Eye className="w-3.5 h-3.5 text-muted-foreground" />
          ) : (
            <EyeOff className="w-3.5 h-3.5 text-muted-foreground" />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 text-destructive hover:text-destructive"
          onClick={() => onDelete(memory.id)}
          disabled={disabled}
          title="Delete"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  )
}
