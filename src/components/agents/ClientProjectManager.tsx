'use client'

import { useState, useTransition, useMemo } from 'react'
import { Plus, X, FolderKanban, Loader2, Link2, RefreshCw, Search } from 'lucide-react'
import { setClientProject, clearClientProject } from '@/actions/agents/agent-projects'

type LinkedProject = {
  id: string
  projectId: string
  project: { id: string; name: string; status: string }
} | null

type AvailableProject = {
  id: string
  name: string
  status: string
  description: string | null
}

interface Props {
  clientId: string
  initialLink: LinkedProject
  availableProjects: AvailableProject[]
}

export function ClientProjectManager({ clientId, initialLink, availableProjects }: Props) {
  const [link, setLink] = useState(initialLink)
  const [picking, setPicking] = useState(false)
  const [pending, startTransition] = useTransition()
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')

  const filteredProjects = useMemo(() => {
    if (!search.trim()) return availableProjects
    const q = search.toLowerCase()
    return availableProjects.filter((p) => p.name.toLowerCase().includes(q))
  }, [availableProjects, search])

  const handleSet = (projectId: string) => {
    setBusy(true)
    startTransition(async () => {
      const res = await setClientProject({ clientId, projectId })
      if ('link' in res && res.link) {
        setLink(res.link as LinkedProject)
        setPicking(false)
      }
      setBusy(false)
    })
  }

  const handleClear = () => {
    setBusy(true)
    startTransition(async () => {
      await clearClientProject(clientId)
      setLink(null)
      setBusy(false)
    })
  }

  return (
    <div className="space-y-3">
      <p className="text-[12px] text-muted-foreground leading-relaxed">
        One project per client. All AI agents inside this client share the same project connection — they can read tasks, search Drive files, and (with your approval) create or update tasks on this project.
      </p>

      {link ? (
        <div className="flex items-center gap-3 rounded-xl ring-1 ring-inset ring-emerald-500/25 bg-emerald-500/[0.06] dark:bg-emerald-500/[0.05] px-3 py-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/12 ring-1 ring-inset ring-emerald-500/25 flex items-center justify-center shrink-0">
            <FolderKanban className="w-[17px] h-[17px] text-emerald-600 dark:text-emerald-300" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[10px] uppercase tracking-[0.08em] text-emerald-600 dark:text-emerald-300/80 font-semibold">Connected project</div>
            <div className="text-[13px] text-foreground font-semibold truncate leading-tight mt-0.5">{link.project.name}</div>
            <div className="text-[10px] text-muted-foreground uppercase tracking-[0.08em] mt-0.5">{link.project.status}</div>
          </div>
          <button
            onClick={() => { setSearch(''); setPicking(true) }}
            disabled={pending}
            className="text-muted-foreground hover:text-foreground transition-colors p-1.5 rounded-md hover:bg-muted/50 disabled:opacity-50"
            title="Change project"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleClear}
            disabled={pending}
            className="text-muted-foreground hover:text-rose-500 transition-colors p-1.5 rounded-md hover:bg-rose-500/10 disabled:opacity-50"
            title="Disconnect"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
          </button>
        </div>
      ) : (
        !picking && (
          <button
            onClick={() => { setSearch(''); setPicking(true) }}
            className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-border text-sm text-muted-foreground hover:text-foreground hover:border-border/80 hover:bg-muted/40 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Connect a project
          </button>
        )
      )}

      {picking && (
        <div className="rounded-xl ring-1 ring-inset ring-border/60 bg-muted/30 dark:bg-card/40 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground font-semibold">
              {link ? 'Replace connected project' : 'Pick a project to connect'}
            </div>
            <button onClick={() => { setPicking(false); setSearch('') }} className="text-muted-foreground hover:text-foreground p-1 rounded">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Search input */}
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground/70 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects…"
              autoFocus
              className="w-full bg-card ring-1 ring-inset ring-border rounded-md pl-8 pr-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-primary/40 transition-colors"
            />
          </div>

          {availableProjects.length === 0 ? (
            <div className="text-sm text-muted-foreground px-2 py-3">No projects available.</div>
          ) : filteredProjects.length === 0 ? (
            <div className="text-sm text-muted-foreground px-2 py-3">No projects match &ldquo;{search}&rdquo;.</div>
          ) : (
            <ul className="max-h-60 overflow-y-auto scroll-modern space-y-1">
              {filteredProjects.map((p) => {
                const isCurrent = link?.projectId === p.id
                return (
                  <li key={p.id}>
                    <button
                      onClick={() => !isCurrent && handleSet(p.id)}
                      disabled={isCurrent || pending}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left text-sm transition-colors ${
                        isCurrent
                          ? 'text-emerald-600 dark:text-emerald-300 bg-emerald-500/10 cursor-default'
                          : 'text-foreground/85 hover:bg-muted/60 disabled:opacity-50'
                      }`}
                    >
                      {pending && busy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />
                      ) : (
                        <Link2 className="w-3.5 h-3.5 text-muted-foreground" />
                      )}
                      <span className="flex-1 truncate">{p.name}</span>
                      {isCurrent && <span className="text-[10px] uppercase tracking-[0.08em] font-semibold text-emerald-600 dark:text-emerald-300">current</span>}
                      <span className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground/70">{p.status}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
