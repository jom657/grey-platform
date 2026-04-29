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
      <p className="text-xs text-white/45 leading-relaxed">
        One project per client. All AI agents inside this client share the same project connection — they can read tasks, search Drive files, and (with your approval) create or update tasks on this project.
      </p>

      {link ? (
        <div className="flex items-center gap-3 rounded-xl border border-emerald-500/15 bg-emerald-500/[0.04] px-3 py-2.5">
          <div className="w-8 h-8 rounded-md bg-emerald-500/15 flex items-center justify-center shrink-0">
            <FolderKanban className="w-4 h-4 text-emerald-300" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[10px] uppercase tracking-wider text-emerald-300/70">Connected project</div>
            <div className="text-sm text-white/95 font-medium truncate">{link.project.name}</div>
            <div className="text-[11px] text-white/40 uppercase tracking-wider">{link.project.status}</div>
          </div>
          <button
            onClick={() => { setSearch(''); setPicking(true) }}
            disabled={pending}
            className="text-white/40 hover:text-white transition-colors p-1.5 rounded hover:bg-white/05 disabled:opacity-50"
            title="Change project"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleClear}
            disabled={pending}
            className="text-white/30 hover:text-red-300 transition-colors p-1.5 rounded hover:bg-white/05 disabled:opacity-50"
            title="Disconnect"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
          </button>
        </div>
      ) : (
        !picking && (
          <button
            onClick={() => { setSearch(''); setPicking(true) }}
            className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-white/15 text-sm text-white/60 hover:text-white hover:border-white/30 hover:bg-white/[0.03] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Connect a project
          </button>
        )
      )}

      {picking && (
        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-xs uppercase tracking-wider text-white/40">
              {link ? 'Replace connected project' : 'Pick a project to connect'}
            </div>
            <button onClick={() => { setPicking(false); setSearch('') }} className="text-white/30 hover:text-white/70">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Search input */}
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/30 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects…"
              autoFocus
              className="w-full bg-white/[0.04] border border-white/10 rounded-md pl-8 pr-3 py-1.5 text-sm text-white/80 placeholder:text-white/25 focus:outline-none focus:border-white/25 transition-colors"
            />
          </div>

          {availableProjects.length === 0 ? (
            <div className="text-sm text-white/40 px-2 py-3">No projects available.</div>
          ) : filteredProjects.length === 0 ? (
            <div className="text-sm text-white/40 px-2 py-3">No projects match &ldquo;{search}&rdquo;.</div>
          ) : (
            <ul className="max-h-60 overflow-y-auto space-y-1">
              {filteredProjects.map((p) => {
                const isCurrent = link?.projectId === p.id
                return (
                  <li key={p.id}>
                    <button
                      onClick={() => !isCurrent && handleSet(p.id)}
                      disabled={isCurrent || pending}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left text-sm transition-colors ${
                        isCurrent
                          ? 'text-emerald-300/80 bg-emerald-500/05 cursor-default'
                          : 'text-white/80 hover:bg-white/05 disabled:opacity-50'
                      }`}
                    >
                      {pending && busy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-white/50" />
                      ) : (
                        <Link2 className="w-3.5 h-3.5 text-white/40" />
                      )}
                      <span className="flex-1 truncate">{p.name}</span>
                      {isCurrent && <span className="text-[10px] uppercase tracking-wider text-emerald-300/70">current</span>}
                      <span className="text-[10px] uppercase tracking-wider text-white/30">{p.status}</span>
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
