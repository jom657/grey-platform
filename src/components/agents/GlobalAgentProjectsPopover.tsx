'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Folder, Globe2, ChevronDown, Search, X, Check, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { setGlobalAgentProjects } from '@/actions/agents/composer-config'

interface ProjectOption {
  id: string
  name: string
  clientName: string | null
}

interface Props {
  agentId: string
  // The projectIds currently allow-listed for this agent. Empty array means
  // "unrestricted" — the agent is available in every project.
  selectedProjectIds: string[]
  allProjects: ProjectOption[]
}

function matchesQuery(p: ProjectOption, q: string) {
  if (!q) return true
  const haystack = `${p.name} ${p.clientName ?? ''}`.toLowerCase()
  return haystack.includes(q)
}

export function GlobalAgentProjectsPopover({
  agentId,
  selectedProjectIds,
  allProjects,
}: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  // Local draft of selected IDs so the user can stage multiple toggles
  // before saving. Seeded from the server-provided list whenever the
  // popover opens.
  const [draft, setDraft] = useState<Set<string>>(() => new Set(selectedProjectIds))

  const q = query.trim().toLowerCase()
  const filtered = useMemo(
    () => allProjects.filter((p) => matchesQuery(p, q)),
    [allProjects, q],
  )

  const isUnrestricted = selectedProjectIds.length === 0
  const draftUnrestricted = draft.size === 0
  const hasChanges = useMemo(() => {
    if (draft.size !== selectedProjectIds.length) return true
    for (const id of selectedProjectIds) if (!draft.has(id)) return true
    return false
  }, [draft, selectedProjectIds])

  const toggle = (projectId: string) => {
    setDraft((prev) => {
      const next = new Set(prev)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }

  const clearAll = () => setDraft(new Set())
  const selectAllFiltered = () =>
    setDraft((prev) => {
      const next = new Set(prev)
      for (const p of filtered) next.add(p.id)
      return next
    })

  const handleSave = () => {
    startTransition(async () => {
      try {
        const result = await setGlobalAgentProjects({
          agentId,
          projectIds: Array.from(draft),
        })
        if ('error' in result) {
          toast.error(result.error)
          return
        }
        toast.success(
          draft.size === 0
            ? 'Agent available in every project'
            : `Restricted to ${draft.size} project${draft.size === 1 ? '' : 's'}`,
        )
        setOpen(false)
        router.refresh()
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to save')
      }
    })
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) {
          setDraft(new Set(selectedProjectIds))
          setQuery('')
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`group/projects inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset transition-colors ${
            isUnrestricted
              ? 'bg-primary/10 text-primary ring-primary/25 hover:bg-primary/15'
              : 'bg-sky-500/10 text-sky-600 dark:text-sky-300 ring-sky-500/25 hover:bg-sky-500/15'
          }`}
        >
          {isUnrestricted ? (
            <Globe2 className="h-3 w-3" strokeWidth={2.5} />
          ) : (
            <Folder className="h-3 w-3" strokeWidth={2.5} />
          )}
          <span className="tabular-nums">
            {isUnrestricted
              ? 'All projects'
              : `${selectedProjectIds.length} project${selectedProjectIds.length === 1 ? '' : 's'}`}
          </span>
          <ChevronDown className="h-3 w-3 opacity-60 transition-transform group-data-[state=open]/projects:rotate-180" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={16}
        className="w-[420px] p-0 overflow-hidden flex flex-col max-h-[var(--radix-popover-content-available-height)]"
      >
        {/* Header */}
        <div className="shrink-0 px-4 py-3 border-b border-border/60 bg-gradient-to-b from-sky-500/[0.04] via-card to-card">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            Project access
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Select which projects can invoke this agent. Leave empty to make it available in every
            project.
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
              placeholder="Search projects or clients…"
              className="w-full h-8 rounded-md border border-border/60 bg-background/60 pl-8 pr-7 text-[12.5px] placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500/40 transition-colors"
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

        {/* Bulk actions row */}
        <div className="shrink-0 px-3 py-1.5 border-b border-border/60 bg-muted/15 flex items-center justify-between gap-2">
          <p className="text-[10.5px] text-muted-foreground">
            {draftUnrestricted ? (
              <span className="text-primary font-medium">Available in every project</span>
            ) : (
              <>
                <span className="font-semibold text-foreground tabular-nums">{draft.size}</span>{' '}
                selected ·{' '}
                <span className="font-semibold text-foreground tabular-nums">
                  {allProjects.length - draft.size}
                </span>{' '}
                blocked
              </>
            )}
          </p>
          <div className="flex items-center gap-1">
            {filtered.length > 0 && filtered.some((p) => !draft.has(p.id)) && (
              <button
                type="button"
                onClick={selectAllFiltered}
                className="text-[10.5px] text-primary hover:underline"
              >
                Select {query ? 'visible' : 'all'}
              </button>
            )}
            {draft.size > 0 && (
              <>
                {filtered.length > 0 && filtered.some((p) => !draft.has(p.id)) && (
                  <span className="text-muted-foreground/40">·</span>
                )}
                <button
                  type="button"
                  onClick={clearAll}
                  className="text-[10.5px] text-muted-foreground hover:text-foreground"
                >
                  Clear
                </button>
              </>
            )}
          </div>
        </div>

        {/* Scrollable list */}
        <div className="flex-1 min-h-0 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="text-[11px] text-muted-foreground italic px-2 py-6 text-center">
              {query ? `No projects match "${query}".` : 'No projects exist yet.'}
            </p>
          ) : (
            <div className="space-y-0.5">
              {filtered.map((p) => {
                const isSelected = draft.has(p.id)
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggle(p.id)}
                    className={`group w-full flex items-center gap-2.5 p-2 rounded-md transition-colors text-left ${
                      isSelected
                        ? 'bg-sky-500/[0.08] hover:bg-sky-500/[0.12]'
                        : 'hover:bg-muted/40'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded border shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-sky-500 border-sky-500 text-white'
                          : 'border-border/70 bg-background/50 group-hover:border-foreground/40'
                      }`}
                    >
                      {isSelected && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] font-medium truncate leading-tight">{p.name}</p>
                      {p.clientName && (
                        <p className="mt-0.5 text-[10.5px] text-muted-foreground truncate leading-tight">
                          {p.clientName}
                        </p>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-3 py-2 border-t border-border/60 bg-muted/20 flex items-center justify-between gap-2">
          <p className="text-[10.5px] text-muted-foreground">
            {isUnrestricted && draftUnrestricted
              ? 'No changes'
              : !isUnrestricted && draftUnrestricted
                ? 'Will unrestrict to all projects'
                : isUnrestricted && !draftUnrestricted
                  ? `Will restrict to ${draft.size}`
                  : hasChanges
                    ? 'Changes pending'
                    : 'No changes'}
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setOpen(false)}
              className="h-7 px-2.5 text-[11.5px]"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleSave}
              disabled={!hasChanges || isPending}
              className="h-7 gap-1 px-3 text-[11.5px]"
            >
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {isPending ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
