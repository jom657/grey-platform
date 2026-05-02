'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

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
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex items-center gap-2 rounded-md border border-input bg-transparent px-3 h-10 hover:bg-muted/40 transition-colors',
            className,
          )}
          aria-label="Choose emoji"
        >
          <span className="text-xl leading-none">{value || '🤖'}</span>
          <span className="text-[12px] text-muted-foreground">Change</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3 space-y-3">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground mb-2">
            Presets
          </p>
          <div className="grid grid-cols-7 gap-1">
            {PRESETS.map((e) => {
              const selected = e === value
              return (
                <button
                  key={e}
                  type="button"
                  onClick={() => {
                    onChange(e)
                    setDraft(e)
                    setOpen(false)
                  }}
                  className={cn(
                    'aspect-square flex items-center justify-center rounded-md text-lg transition-all',
                    selected
                      ? 'ring-2 ring-primary bg-primary/12'
                      : 'hover:bg-muted/50',
                  )}
                  aria-label={`Choose ${e}`}
                  aria-pressed={selected}
                >
                  {e}
                </button>
              )
            })}
          </div>
        </div>
        <div className="border-t pt-3">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground mb-2">
            Or paste your own
          </p>
          <div className="flex items-center gap-2">
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={4}
              className="text-center text-xl h-9 w-16"
              aria-label="Custom emoji"
              autoFocus={false}
            />
            <button
              type="button"
              onClick={() => {
                if (draft.trim()) {
                  onChange(draft.trim())
                  setOpen(false)
                }
              }}
              className="text-[12px] font-medium text-primary hover:underline"
            >
              Use
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
