import Link from 'next/link'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Globe, Sparkles, ArrowRight, Lock, Plus } from 'lucide-react'
import { listGlobalAgents } from '@/actions/agents/composer-config'

export const dynamic = 'force-dynamic'

export default async function GlobalAgentsPage() {
  const agents = await listGlobalAgents()

  return (
    <div className="mx-auto w-full max-w-[1100px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
            <Globe className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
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

      <Card className="!py-0 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 border-b border-border/60">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">
                Agent
              </th>
              <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">
                Model
              </th>
              <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground/90 text-[10px] uppercase tracking-[0.1em]">
                Type
              </th>
              <th className="text-right px-4 py-2.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {agents.map((a) => (
              <tr key={a.id} className="hover:bg-muted/30 transition-colors">
                <td className="px-4 py-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="text-lg" aria-hidden>
                      {a.avatarEmoji ?? '🤖'}
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">{a.name}</div>
                      <div className="text-[12px] text-muted-foreground line-clamp-1">
                        {a.role}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <code className="text-[11px] text-muted-foreground font-mono">{a.model}</code>
                  <div className="text-[10px] text-muted-foreground/70 uppercase tracking-wide">
                    {a.provider}
                  </div>
                </td>
                <td className="px-4 py-3">
                  {a.isBuiltIn ? (
                    <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded font-semibold ring-1 ring-inset bg-amber-500/12 text-amber-500 ring-amber-500/20">
                      <Lock className="h-3 w-3" />
                      System
                    </span>
                  ) : (
                    <span className="text-[11px] px-1.5 py-0.5 rounded font-semibold ring-1 ring-inset bg-primary/12 text-primary ring-primary/20">
                      Custom
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <Link
                    href={`/agents/global/${a.id}/settings`}
                    className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline font-medium"
                  >
                    Configure
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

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
