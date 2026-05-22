import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Globe, Sparkles, ArrowRight, Lock, Plus } from 'lucide-react'
import {
  listGlobalAgents,
  listGlobalAgentProjects,
  listProjectsForGlobalAgentScope,
} from '@/actions/agents/composer-config'
import { getSkills, getAgentSkills } from '@/actions/agents/skills'
import { GlobalAgentSkillsPopover } from '@/components/agents/GlobalAgentSkillsPopover'
import { GlobalAgentProjectsPopover } from '@/components/agents/GlobalAgentProjectsPopover'

export const dynamic = 'force-dynamic'

export default async function GlobalAgentsPage() {
  const agents = await listGlobalAgents()
  const [allSkills, attachedByAgent, allProjects, projectsByAgent] = await Promise.all([
    getSkills(),
    Promise.all(agents.map((a) => getAgentSkills(a.id))),
    listProjectsForGlobalAgentScope(),
    Promise.all(agents.map((a) => listGlobalAgentProjects(a.id))),
  ])
  const attachedMap = new Map(agents.map((a, i) => [a.id, attachedByAgent[i]]))
  const projectsMap = new Map(agents.map((a, i) => [a.id, projectsByAgent[i]]))

  return (
    <div className="mx-auto w-full max-w-[1100px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
            <Globe className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>AI Agents · Global · Admin only</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              Global Agents
            </h1>
            <p className="text-sm text-muted-foreground">
              {agents.length} global agent{agents.length !== 1 ? 's' : ''}. These are not tied
              to any specific client — they run cross-project and are invocable from every
              project's AI tab. Members can use them; only ADMIN/MANAGER can configure them.
            </p>
          </div>
        </div>
        <Button asChild className="gap-1.5">
          <Link href="/agents/global/new">
            <Plus className="h-4 w-4" />
            New global agent
          </Link>
        </Button>
      </div>

      <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]">
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
        <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl" />
        <span aria-hidden className="pointer-events-none absolute -bottom-24 -left-24 h-44 w-44 rounded-full bg-cyan-500/[0.04] blur-3xl" />

        <table className="relative w-full text-sm">
          <thead>
            <tr className="relative bg-gradient-to-b from-primary/[0.05] via-muted/30 to-transparent border-b border-border/50 [&_th]:h-11 [&_th+th]:border-l [&_th+th]:border-foreground/[0.04]">
              <th className="text-left px-5 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">
                Agent
              </th>
              <th className="text-left px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">
                Model
              </th>
              <th className="text-left px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">
                Type
              </th>
              <th className="text-left px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">
                Skills
              </th>
              <th className="text-left px-4 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]">
                Projects
              </th>
              <th className="text-right px-5 font-semibold text-muted-foreground text-[11px] uppercase tracking-[0.08em]" />
            </tr>
          </thead>
          <tbody>
            {agents.map((a) => (
              <tr
                key={a.id}
                className="group relative h-[68px] border-b border-border/30 last:border-0 transition-colors hover:bg-muted/30 after:content-[''] after:absolute after:left-0 after:top-1.5 after:bottom-1.5 after:w-[2px] after:rounded-r-full after:bg-gradient-to-b after:from-primary/0 after:via-primary after:to-primary/0 after:opacity-0 after:transition-opacity after:duration-300 hover:after:opacity-100 after:pointer-events-none after:z-[1]"
              >
                <td className="px-5">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl text-base shrink-0 bg-primary/12 ring-1 ring-inset ring-primary/20" aria-hidden>
                      {a.avatarEmoji ?? '🤖'}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold truncate leading-tight text-foreground group-hover:text-primary transition-colors">
                        {a.name}
                      </div>
                      <div className="mt-1 text-[11.5px] truncate leading-tight text-muted-foreground">
                        {a.role}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="px-4">
                  <code className="text-[11px] text-foreground/85 font-mono">{a.model}</code>
                  <div className="mt-0.5 text-[10px] text-muted-foreground uppercase tracking-[0.08em]">
                    {a.provider}
                  </div>
                </td>
                <td className="px-4">
                  {a.isBuiltIn ? (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-semibold ring-1 ring-inset bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25">
                      <Lock className="h-3 w-3" />
                      System
                    </span>
                  ) : (
                    <span className="inline-flex items-center text-[11px] px-2 py-0.5 rounded-full font-semibold ring-1 ring-inset bg-primary/12 text-primary ring-primary/25">
                      Custom
                    </span>
                  )}
                </td>
                <td className="relative z-10 px-4">
                  <GlobalAgentSkillsPopover
                    agentId={a.id}
                    attachedSkills={attachedMap.get(a.id) ?? []}
                    allSkills={allSkills}
                  />
                </td>
                <td className="relative z-10 px-4">
                  <GlobalAgentProjectsPopover
                    agentId={a.id}
                    selectedProjectIds={(projectsMap.get(a.id) ?? []).map((p) => p.projectId)}
                    allProjects={allProjects}
                  />
                </td>
                <td className="relative z-10 px-5 text-right">
                  <Link
                    href={`/agents/global/${a.id}/settings`}
                    className="inline-flex items-center gap-1.5 text-[12.5px] text-primary hover:text-primary/80 hover:gap-2 font-medium tracking-tight transition-all"
                  >
                    Configure
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground italic">
        Global agents are accessible from every project's AI tab. To restrict an agent to a
        single client, create it under that client instead at{' '}
        <Link href="/agents" className="text-primary hover:underline">
          Clients
        </Link>
        .
      </p>
    </div>
  )
}
