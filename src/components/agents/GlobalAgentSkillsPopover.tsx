'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Trash2, Zap, ChevronDown, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { attachSkill, detachSkill } from '@/actions/agents/skills'
import type { Skill } from '@/types/agents'

interface AgentSkillRow {
  id: string
  skillId: string
  enabled: boolean
  skill: Skill
}

interface Props {
  agentId: string
  attachedSkills: AgentSkillRow[]
  allSkills: Skill[]
}

function skillTypeLabel(t: Skill['skillType']) {
  if (t === 'PROMPT_ONLY') return 'Prompt'
  if (t === 'HTTP') return 'HTTP'
  return 'Chain'
}

function matchesQuery(skill: Skill, q: string) {
  if (!q) return true
  const haystack = `${skill.displayName} ${skill.name} ${skill.description ?? ''}`.toLowerCase()
  return haystack.includes(q)
}

export function GlobalAgentSkillsPopover({ agentId, attachedSkills, allSkills }: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const attachedIds = useMemo(() => new Set(attachedSkills.map((s) => s.skillId)), [attachedSkills])
  const available = useMemo(
    () => allSkills.filter((s) => !attachedIds.has(s.id)),
    [allSkills, attachedIds],
  )
  const count = attachedSkills.length

  const q = query.trim().toLowerCase()
  const filteredAttached = useMemo(
    () => attachedSkills.filter((as) => matchesQuery(as.skill, q)),
    [attachedSkills, q],
  )
  const filteredAvailable = useMemo(
    () => available.filter((s) => matchesQuery(s, q)),
    [available, q],
  )

  const isSearching = q.length > 0
  const noMatches = isSearching && filteredAttached.length === 0 && filteredAvailable.length === 0

  const handleAttach = (skillId: string) => {
    startTransition(async () => {
      try {
        await attachSkill(agentId, skillId)
        toast.success('Skill attached')
        router.refresh()
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to attach skill')
      }
    })
  }

  const handleDetach = (skillId: string) => {
    startTransition(async () => {
      try {
        await detachSkill(agentId, skillId)
        toast.success('Skill removed')
        router.refresh()
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to remove skill')
      }
    })
  }

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQuery('') }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="group/skills inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset transition-colors bg-amber-500/10 text-amber-600 dark:text-amber-300 ring-amber-500/25 hover:bg-amber-500/15"
        >
          <Zap className="h-3 w-3" strokeWidth={2.5} />
          <span className="tabular-nums">
            {count} {count === 1 ? 'skill' : 'skills'}
          </span>
          <ChevronDown className="h-3 w-3 opacity-60 transition-transform group-data-[state=open]/skills:rotate-180" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={16}
        className="w-[380px] p-0 overflow-hidden flex flex-col max-h-[var(--radix-popover-content-available-height)]"
      >
        {/* Header */}
        <div className="shrink-0 px-4 py-3 border-b border-border/60 bg-gradient-to-b from-amber-500/[0.04] via-card to-card">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            Attached skills
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Calls into the global skill library — agent invokes them as <code className="text-[10.5px]">skill__&lt;name&gt;</code>.
          </p>
        </div>

        {/* Search */}
        <div className="shrink-0 px-3 py-2 border-b border-border/60 bg-card/60">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground/70" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search skills…"
              className="w-full h-8 rounded-md border border-border/60 bg-background/60 pl-8 pr-7 text-[12.5px] placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500/40 transition-colors"
              autoFocus
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 h-5 w-5 inline-flex items-center justify-center rounded text-muted-foreground/70 hover:text-foreground hover:bg-muted/60 transition-colors"
                title="Clear search"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable list area */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          {noMatches && (
            <p className="text-[11px] text-muted-foreground italic px-1 py-4 text-center">
              No skills match &ldquo;{query}&rdquo;.
            </p>
          )}

          {/* Attached */}
          {!noMatches && (
            <>
              {filteredAttached.length === 0 && !isSearching && attachedSkills.length === 0 ? (
                <p className="text-xs text-muted-foreground italic px-1">
                  No skills attached yet.
                </p>
              ) : filteredAttached.length > 0 ? (
                <div className="space-y-1.5">
                  {isSearching && (
                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground mb-1.5 px-0.5">
                      Attached · {filteredAttached.length}
                    </p>
                  )}
                  {filteredAttached.map((as) => (
                    <div
                      key={as.id}
                      className="group flex items-center gap-2 p-2 rounded-lg border border-border/60 bg-card/50"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-[12.5px] font-medium truncate leading-tight">
                          {as.skill.displayName}
                        </p>
                        {as.skill.description && (
                          <p className="mt-0.5 text-[11px] text-muted-foreground truncate leading-tight">
                            {as.skill.description}
                          </p>
                        )}
                      </div>
                      <Badge variant="secondary" className="text-[10px] shrink-0">
                        {skillTypeLabel(as.skill.skillType)}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-destructive shrink-0 opacity-60 group-hover:opacity-100 transition-opacity"
                        onClick={() => handleDetach(as.skillId)}
                        disabled={isPending}
                        title="Remove skill"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              ) : null}

              {/* Available */}
              {filteredAvailable.length > 0 && (
                <div className={filteredAttached.length > 0 ? 'pt-1' : ''}>
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground mb-1.5 px-0.5">
                    Available{isSearching ? ` · ${filteredAvailable.length}` : ''}
                  </p>
                  <div className="space-y-1.5">
                    {filteredAvailable.map((skill) => (
                      <div
                        key={skill.id}
                        className="flex items-center gap-2 p-2 rounded-lg border border-dashed border-border/70 hover:border-border hover:bg-muted/30 transition-colors"
                      >
                        <div className="flex-1 min-w-0">
                          <p className="text-[12.5px] font-medium truncate leading-tight">
                            {skill.displayName}
                          </p>
                          {skill.description && (
                            <p className="mt-0.5 text-[11px] text-muted-foreground truncate leading-tight">
                              {skill.description}
                            </p>
                          )}
                        </div>
                        <Badge variant="outline" className="text-[10px] shrink-0">
                          {skillTypeLabel(skill.skillType)}
                        </Badge>
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-7 w-7 shrink-0"
                          onClick={() => handleAttach(skill.id)}
                          disabled={isPending}
                          title="Attach skill"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!isSearching && available.length === 0 && attachedSkills.length > 0 && (
                <p className="text-[11px] text-muted-foreground italic px-1">
                  All global skills are already attached.
                </p>
              )}
              {!isSearching && available.length === 0 && attachedSkills.length === 0 && (
                <p className="text-[11px] text-muted-foreground italic px-1">
                  No skills exist yet. Create one at <code>/agents/skills/new</code>.
                </p>
              )}
            </>
          )}
        </div>

        {/* Footer count */}
        {!isSearching && (attachedSkills.length > 0 || available.length > 0) && (
          <div className="shrink-0 px-4 py-2 border-t border-border/60 bg-muted/20 text-[10.5px] text-muted-foreground flex items-center justify-between">
            <span>
              <span className="font-semibold text-foreground tabular-nums">{attachedSkills.length}</span> attached
            </span>
            <span>
              <span className="font-semibold text-foreground tabular-nums">{available.length}</span> available
            </span>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
