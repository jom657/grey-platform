'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'

// Curated set of common agent / role / AI emojis. Users can also paste anything.
const PRESETS = [
  '🤖', '✨', '🧠', '💡',
  '📝', '✏️', '📊', '📈',
  '🎯', '🚀', '⚡', '🔥',
  '💎', '🎨', '📚', '📖',
  '🔍', '🧩', '🛠️', '⚙️',
  '📤', '📥', '💬', '🗣️',
  '👋', '🌟', '🌐', '📞',
]

interface Props {
  value: string
  onChange: (emoji: string) => void
  className?: string
}

export function EmojiPicker({ value, onChange, className }: Props) {
  const [showAll, setShowAll] = useState(false)
  const visible = showAll ? PRESETS : PRESETS.slice(0, 16)

  return (
    <div className={cn('space-y-2', className)}>
      <div className="grid grid-cols-8 gap-1">
        {visible.map((e) => {
          const selected = e === value
          return (
            <button
              key={e}
              type="button"
              onClick={() => onChange(e)}
              className={cn(
                'aspect-square flex items-center justify-center rounded-md text-lg ring-1 transition-all',
                selected
                  ? 'ring-primary bg-primary/12 scale-105'
                  : 'ring-border/40 hover:ring-border hover:bg-muted/40'
              )}
              aria-label={`Choose ${e}`}
              aria-pressed={selected}
            >
              {e}
            </button>
          )
        })}
      </div>
      {!showAll && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="text-[11px] text-muted-foreground hover:text-foreground"
        >
          Show more presets
        </button>
      )}
      <div className="flex items-center gap-2">
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={4}
          className="text-center text-xl h-10 w-16 font-medium"
          aria-label="Custom emoji"
        />
        <span className="text-[11px] text-muted-foreground">
          Or paste any emoji
        </span>
      </div>
    </div>
  )
}
