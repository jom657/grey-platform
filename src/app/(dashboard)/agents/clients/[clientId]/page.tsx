import { getClient } from '@/actions/agents/clients'
import { getMemories } from '@/actions/agents/memories'
import { getClientActivity } from '@/actions/agents/activity'
import { getOrCreateClientAssistant } from '@/actions/agents/assistant'
import { getAgentUsageStats } from '@/actions/agents/agents'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Settings, Bot, BookOpen, MessageSquare, Brain, Library,
  Activity, Plus, ArrowRight, ExternalLink, Sparkles, Zap, Coins, Trophy,
} from 'lucide-react'
import { MemoryList } from '@/components/agents/MemoryList'
import { ActivityFeed } from '@/components/agents/ActivityFeed'
import { AgentsTable } from '@/components/agents/AgentsTable'
import { ClientAssistantPanel } from '@/components/agents/ClientAssistantPanel'
import { formatCostCents } from '@/lib/agents/cost-calculator'
import prisma from '@/lib/prisma'

export const dynamic = 'force-dynamic'

function fmtTokens(n: number): string {
  if (n === 0) return '0'
  if (n < 1_000) return String(n)
  if (n < 1_000_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return `${(n / 1_000_000).toFixed(2).replace(/\.00$/, '')}M`
}

function timeAgoShort(date: Date | null): string {
  if (!date) return 'no activity yet'
  const s = Math.floor((Date.now() - new Date(date).getTime()) / 1000)
  if (s < 60) return 'active just now'
  if (s < 3600) return `active ${Math.floor(s / 60)}m ago`
  if (s < 86400) return `active ${Math.floor(s / 3600)}h ago`
  if (s < 86400 * 7) return `active ${Math.floor(s / 86400)}d ago`
  return `idle since ${new Date(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params

  const weekAgo = new Date(Date.now() - 7 * 86400 * 1000)

  const [
    client, memories, activity, contentCount, conversationCount,
    assistantData, agentStats,
    deltaAgents, deltaDocs, deltaConvos, deltaContent, deltaMemories,
  ] = await Promise.all([
    getClient(clientId),
    getMemories(clientId),
    getClientActivity(clientId, 20),
    prisma.contentOutput.count({ where: { clientId } }).catch(() => 0),
    prisma.agentConversation.count({ where: { clientId, messages: { some: {} } } }).catch(() => 0),
    getOrCreateClientAssistant(clientId).catch(() => null),
    getAgentUsageStats(clientId).catch(() => []),
    prisma.agent.count({ where: { clientId, isBuiltIn: false, createdAt: { gte: weekAgo } } }).catch(() => 0),
    prisma.knowledgeDocument.count({ where: { clientId, createdAt: { gte: weekAgo } } }).catch(() => 0),
    prisma.agentConversation.count({ where: { clientId, messages: { some: {} }, createdAt: { gte: weekAgo } } }).catch(() => 0),
    prisma.contentOutput.count({ where: { clientId, createdAt: { gte: weekAgo } } }).catch(() => 0),
    prisma.agentMemory.count({ where: { clientId, active: true, createdAt: { gte: weekAgo } } }).catch(() => 0),
  ])

  if (!client) notFound()

  const activeMemories = memories.filter((m) => m.active).length

  // Aggregate usage across all agents (built-in + user)
  const totalTokens = agentStats.reduce((s, a) => s + a.totalTokens, 0)
  const totalCostCents = agentStats.reduce((s, a) => s + a.totalCostCents, 0)
  const topAgentStat = [...agentStats].sort((a, b) => b.totalTokens - a.totalTokens)[0]
  const topAgent = topAgentStat
    ? client.agents.find((a) => a.id === topAgentStat.agentId) ?? null
    : null
  const lastActivityAt = activity[0]?.createdAt ?? null

  const stats = [
    {
      icon: Bot,
      label: 'Agents',
      count: client.agents.filter((a) => !a.isBuiltIn).length,
      delta: deltaAgents,
      href: `/agents/clients/${clientId}/agents/new`,
      iconClass: 'text-primary bg-primary/12 ring-primary/20',
      glow: 'bg-primary/15',
    },
    {
      icon: BookOpen,
      label: 'KB Docs',
      count: client._count.documents,
      delta: deltaDocs,
      href: `/agents/clients/${clientId}/knowledge`,
      iconClass: 'text-accent bg-accent/12 ring-accent/20',
      glow: 'bg-accent/15',
    },
    {
      icon: MessageSquare,
      label: 'Conversations',
      count: conversationCount,
      delta: deltaConvos,
      href: `/agents/clients/${clientId}/conversations`,
      iconClass: 'text-emerald-500 bg-emerald-500/12 ring-emerald-500/20',
      glow: 'bg-emerald-500/15',
    },
    {
      icon: Library,
      label: 'Content',
      count: contentCount,
      delta: deltaContent,
      href: `/agents/clients/${clientId}/content`,
      iconClass: 'text-amber-500 bg-amber-500/12 ring-amber-500/20',
      glow: 'bg-amber-500/15',
    },
    {
      icon: Brain,
      label: 'Memories',
      count: activeMemories,
      delta: deltaMemories,
      href: null,
      iconClass: 'text-rose-500 bg-rose-500/12 ring-rose-500/20',
      glow: 'bg-rose-500/15',
    },
  ]

  // Filter user-created agents (exclude built-in assistant)
  const userAgents = client.agents.filter((a) => !a.isBuiltIn)

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div
            className="flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-2xl text-2xl font-bold shrink-0 select-none ring-1 ring-inset"
            style={{
              background: client.primaryColor
                ? `${client.primaryColor}22`
                : 'oklch(from var(--primary) l c h / 0.16)',
              color: client.primaryColor ?? 'oklch(from var(--primary) l c h)',
              borderColor: client.primaryColor ? `${client.primaryColor}33` : 'oklch(from var(--primary) l c h / 0.25)',
            }}
          >
            {client.name.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>AI Agents · Client</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              {client.name}
            </h1>
            {client.slogan && (
              <p className="text-sm text-muted-foreground">{client.slogan}</p>
            )}
            <div className="flex items-center gap-2 flex-wrap pt-0.5">
              {/* Status pill */}
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold ring-1 ring-inset ${
                  lastActivityAt
                    ? 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25'
                    : 'bg-muted/70 text-muted-foreground ring-border/60'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${lastActivityAt ? 'bg-emerald-500' : 'bg-muted-foreground/60'}`}
                />
                {timeAgoShort(lastActivityAt)}
              </span>
              {client.websiteUrl && (
                <a
                  href={client.websiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-primary/85 hover:text-primary transition-colors"
                >
                  <ExternalLink className="h-3 w-3" />
                  {client.websiteUrl.replace(/^https?:\/\//, '')}
                </a>
              )}
            </div>
          </div>
        </div>

        <Button asChild variant="outline" size="sm" className="shrink-0 rounded-lg gap-1.5">
          <Link href={`/agents/clients/${clientId}/settings`}>
            <Settings className="h-4 w-4" />
            Settings
          </Link>
        </Button>
      </div>

      {/* Usage summary */}
      <Card className="relative overflow-hidden !py-0">
        <div className="pointer-events-none absolute -top-16 -right-12 h-40 w-40 rounded-full bg-primary/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-20 -left-12 h-44 w-44 rounded-full bg-accent/12 blur-3xl" />
        <div className="relative grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-border/60">
          {/* Tokens */}
          <div className="p-5 flex items-center gap-4 min-w-0">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/12 text-amber-500 ring-1 ring-inset ring-amber-500/20 shrink-0">
              <Zap className="h-5 w-5" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/85">
                Tokens used
              </p>
              <p className="text-[22px] font-bold tabular-nums tracking-tight text-foreground leading-none mt-1.5">
                {fmtTokens(totalTokens)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">
                across {agentStats.length} agent{agentStats.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          {/* Cost */}
          <div className="p-5 flex items-center gap-4 min-w-0">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-500 ring-1 ring-inset ring-emerald-500/20 shrink-0">
              <Coins className="h-5 w-5" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/85">
                Total cost
              </p>
              <p className="text-[22px] font-bold tabular-nums tracking-tight text-foreground leading-none mt-1.5">
                {totalCostCents > 0 ? formatCostCents(totalCostCents) : '$0.00'}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">
                lifetime spend on this client
              </p>
            </div>
          </div>

          {/* Top agent */}
          <div className="p-5 flex items-center gap-4 min-w-0">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shrink-0">
              <Trophy className="h-5 w-5" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/85">
                Top agent
              </p>
              {topAgent && topAgentStat && topAgentStat.totalTokens > 0 ? (
                <>
                  <p className="text-[15px] font-bold tracking-tight text-foreground leading-tight mt-1.5 truncate flex items-center gap-1.5">
                    {topAgent.isBuiltIn
                      ? <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
                      : <span className="text-base shrink-0">{topAgent.avatarEmoji ?? '🤖'}</span>}
                    <span className="truncate">{topAgent.isBuiltIn ? 'Client Assistant' : topAgent.name}</span>
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-1 tabular-nums">
                    {fmtTokens(topAgentStat.totalTokens)} tokens · {formatCostCents(topAgentStat.totalCostCents)}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[15px] font-bold text-muted-foreground leading-tight mt-1.5">
                    No usage yet
                  </p>
                  <p className="text-[11px] text-muted-foreground/80 mt-1">
                    Start a conversation to see stats
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* Stats row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
        {stats.map(({ icon: Icon, label, count, delta, href, iconClass, glow }) => {
          const card = (
            <Card className="group relative overflow-hidden h-full !py-0 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md">
              <div className={`pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-50 transition-opacity group-hover:opacity-80 ${glow}`} />
              <div className="relative p-4">
                <div className={`flex h-9 w-9 items-center justify-center rounded-xl mb-3 ring-1 ring-inset ${iconClass}`}>
                  <Icon className="h-[17px] w-[17px]" strokeWidth={2} />
                </div>
                <p className="text-[28px] font-bold tabular-nums tracking-tight text-foreground leading-none">{count}</p>
                <div className="flex items-center justify-between gap-2 mt-1.5">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  {delta > 0 ? (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold tabular-nums px-1.5 py-0.5 rounded-md bg-emerald-500/12 text-emerald-500 ring-1 ring-inset ring-emerald-500/20">
                      +{delta} <span className="font-normal opacity-80">7d</span>
                    </span>
                  ) : (
                    <span className="text-[10px] text-muted-foreground/50 tabular-nums">—</span>
                  )}
                </div>
                {href && (
                  <ArrowRight className="absolute top-4 right-4 h-3.5 w-3.5 text-muted-foreground/40 transition-all group-hover:text-foreground group-hover:translate-x-0.5" />
                )}
              </div>
            </Card>
          )
          return href ? (
            <Link key={label} href={href} className="block">
              {card}
            </Link>
          ) : (
            <div key={label}>{card}</div>
          )
        })}
      </div>

      {/* Agents section */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
              <Bot className="h-[15px] w-[15px]" />
            </div>
            <h2 className="text-[15px] font-semibold tracking-tight">Agents</h2>
          </div>
          <Button asChild size="sm" variant="outline" className="rounded-lg gap-1.5 h-8">
            <Link href={`/agents/clients/${clientId}/agents/new`}>
              <Plus className="h-3.5 w-3.5" />
              New Agent
            </Link>
          </Button>
        </div>

        {userAgents.length === 0 ? (
          <Card className="!py-0">
            <div className="flex flex-col items-center justify-center text-center py-12 px-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/12 text-primary mb-3 ring-1 ring-inset ring-primary/20">
                <Bot className="h-6 w-6" strokeWidth={2} />
              </div>
              <p className="text-sm font-semibold text-foreground">No agents yet</p>
              <p className="text-xs text-muted-foreground mt-1">Create the first agent for this client.</p>
              <Button asChild size="sm" className="mt-4 rounded-lg gap-1.5">
                <Link href={`/agents/clients/${clientId}/agents/new`}>
                  <Plus className="h-3.5 w-3.5" />
                  Create first agent
                </Link>
              </Button>
            </div>
          </Card>
        ) : (
          <AgentsTable agents={userAgents} stats={agentStats} clientId={clientId} />
        )}
      </div>

      {/* Memory section */}
      <Card className="relative overflow-hidden !py-0">
        <div className="pointer-events-none absolute -top-16 -right-16 h-36 w-36 rounded-full bg-rose-500/10 blur-3xl" />
        <div className="relative">
          <div className="flex items-center gap-2.5 px-5 pt-5 pb-3 flex-wrap">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/12 text-rose-500 ring-1 ring-inset ring-rose-500/20">
              <Brain className="h-[15px] w-[15px]" />
            </div>
            <h2 className="text-[15px] font-semibold tracking-tight">Memory</h2>
            {activeMemories > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/12 text-rose-500 ring-1 ring-inset ring-rose-500/20">
                {activeMemories} active
              </span>
            )}
            <p className="ml-auto text-[11px] text-muted-foreground/80 hidden sm:block">
              Auto-extracted after conversations · injected into every agent&apos;s context
            </p>
          </div>

          <div className="relative">
            <div className="scroll-modern px-5 pb-5" style={{ maxHeight: '300px', overflowY: 'auto' }}>
              <MemoryList clientId={clientId} initialMemories={memories} />
            </div>
            <div
              className="absolute bottom-0 left-0 right-0 h-8 pointer-events-none rounded-b-2xl"
              style={{ background: 'linear-gradient(to top, oklch(from var(--card) l c h) 0%, transparent 100%)' }}
            />
          </div>
        </div>
      </Card>

      {/* Activity section */}
      <Card className="relative overflow-hidden !py-0">
        <div className="pointer-events-none absolute -top-16 -right-16 h-36 w-36 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="relative">
          <div className="flex items-center gap-2.5 px-5 pt-5 pb-3">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-500 ring-1 ring-inset ring-emerald-500/20">
              <Activity className="h-[15px] w-[15px]" />
            </div>
            <h2 className="text-[15px] font-semibold tracking-tight">Recent Activity</h2>
          </div>

          <div className="relative">
            <div className="scroll-modern px-5 pb-5" style={{ maxHeight: '340px', overflowY: 'auto' }}>
              <ActivityFeed events={activity} />
            </div>
            <div
              className="absolute bottom-0 left-0 right-0 h-8 pointer-events-none rounded-b-2xl"
              style={{ background: 'linear-gradient(to top, oklch(from var(--card) l c h) 0%, transparent 100%)' }}
            />
          </div>
        </div>
      </Card>

      {/* Floating Client Assistant */}
      {assistantData && (
        <ClientAssistantPanel
          clientId={clientId}
          agent={assistantData.agent}
        />
      )}
    </div>
  )
}
