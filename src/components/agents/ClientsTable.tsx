'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { ArrowRight, Bot, BookOpen, MessageSquare, Zap, Search, ExternalLink, DollarSign } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Card } from '@/components/ui/card'
import type { ClientWithStats } from '@/types/agents'
import { formatCostCents } from '@/lib/agents/cost-calculator'

interface Props {
  clients: ClientWithStats[]
}

function formatTokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

export function ClientsTable({ clients }: Props) {
  const [search, setSearch] = useState('')

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    if (!q) return clients
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        c.slogan?.toLowerCase().includes(q)
    )
  }, [clients, search])

  const totals = useMemo(
    () => ({
      tokens: clients.reduce((s, c) => s + c.totalTokens, 0),
      cost: clients.reduce((s, c) => s + c.totalCostCents, 0),
      convos: clients.reduce((s, c) => s + c._count.conversations, 0),
    }),
    [clients]
  )

  if (clients.length === 0) {
    return (
      <Card className="!py-0">
        <div className="flex flex-col items-center justify-center text-center py-20 px-6">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/12 text-primary mb-4 ring-1 ring-inset ring-primary/20">
            <Bot className="h-7 w-7" strokeWidth={1.8} />
          </div>
          <p className="text-base font-semibold text-foreground">No clients yet</p>
          <p className="text-sm text-muted-foreground mt-1">Create your first client to get started.</p>
        </div>
      </Card>
    )
  }

  const summaryCards = [
    {
      label: 'Total Agents',
      value: clients.reduce((s, c) => s + c._count.agents, 0).toLocaleString(),
      icon: Bot,
      iconClass: 'text-primary bg-primary/12 ring-primary/20',
      glow: 'bg-primary/15',
    },
    {
      label: 'Total Tokens Used',
      value: formatTokens(totals.tokens),
      icon: Zap,
      iconClass: 'text-amber-500 bg-amber-500/12 ring-amber-500/20',
      glow: 'bg-amber-500/15',
    },
    {
      label: 'Total AI Cost',
      value: totals.cost > 0 ? formatCostCents(totals.cost) : '$0.00',
      icon: DollarSign,
      iconClass: 'text-accent bg-accent/12 ring-accent/20',
      glow: 'bg-accent/15',
    },
  ]

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        {summaryCards.map(({ label, value, icon: Icon, iconClass, glow }) => (
          <Card key={label} className="relative overflow-hidden !py-0">
            <div className={`pointer-events-none absolute -top-14 -right-14 h-32 w-32 rounded-full blur-3xl opacity-60 ${glow}`} />
            <div className="relative px-5 py-4">
              <div className="flex items-center gap-2 mb-2">
                <div className={`flex h-7 w-7 items-center justify-center rounded-lg ring-1 ring-inset ${iconClass}`}>
                  <Icon className="h-3.5 w-3.5" />
                </div>
                <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground/90">{label}</span>
              </div>
              <p className="text-[26px] font-bold tabular-nums tracking-tight text-foreground">{value}</p>
            </div>
          </Card>
        ))}
      </div>

      {/* Search */}
      <div className="relative max-w-xs">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground/70 pointer-events-none" />
        <Input
          placeholder="Search clients…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-8 h-9 text-sm rounded-lg"
        />
      </div>

      {/* Table */}
      {filtered.length === 0 ? (
        <Card className="!py-0">
          <div className="py-12 text-center">
            <p className="text-sm text-muted-foreground">No clients match &ldquo;{search}&rdquo;</p>
          </div>
        </Card>
      ) : (
        <Card className="!py-0 overflow-hidden">
          {/* Header */}
          <div className="hidden md:grid grid-cols-[1fr_80px_80px_80px_110px_110px_44px] gap-4 px-5 py-3 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground/90 bg-muted/40 border-b border-border/60">
            <span>Client</span>
            <span className="text-center">Agents</span>
            <span className="text-center">KB Docs</span>
            <span className="text-center">Convos</span>
            <span className="text-right">Tokens</span>
            <span className="text-right">Cost</span>
            <span />
          </div>

          {/* Rows */}
          <div className="divide-y divide-border/50">
            {filtered.map((client) => (
              <Link
                key={client.id}
                href={`/agents/clients/${client.id}`}
                className="grid grid-cols-1 md:grid-cols-[1fr_80px_80px_80px_110px_110px_44px] gap-3 md:gap-4 px-4 sm:px-5 py-3.5 items-center group hover:bg-muted/40 transition-colors"
              >
                {/* Client identity */}
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-sm font-bold shrink-0 select-none ring-1 ring-inset"
                    style={{
                      background: client.primaryColor
                        ? `${client.primaryColor}22`
                        : 'oklch(from var(--primary) l c h / 0.12)',
                      color: client.primaryColor ?? 'oklch(from var(--primary) l c h)',
                      borderColor: client.primaryColor ? `${client.primaryColor}33` : 'oklch(from var(--primary) l c h / 0.20)',
                    }}
                  >
                    {client.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                      {client.name}
                    </p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      {client.slogan ? (
                        <p className="text-xs text-muted-foreground truncate">{client.slogan}</p>
                      ) : client.websiteUrl ? (
                        <p className="text-xs text-muted-foreground/80 truncate flex items-center gap-1">
                          <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                          {client.websiteUrl.replace(/^https?:\/\//, '')}
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground/60 italic">No description</p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Agents */}
                <div className="text-center">
                  <span className="inline-flex items-center justify-center gap-1 text-xs text-foreground/80 tabular-nums">
                    <Bot className="h-3 w-3 text-primary shrink-0" />
                    {client._count.agents}
                  </span>
                </div>

                {/* KB Docs */}
                <div className="text-center">
                  <span className="inline-flex items-center justify-center gap-1 text-xs text-foreground/80 tabular-nums">
                    <BookOpen className="h-3 w-3 text-accent shrink-0" />
                    {client._count.documents}
                  </span>
                </div>

                {/* Conversations */}
                <div className="text-center">
                  <span className="inline-flex items-center justify-center gap-1 text-xs text-foreground/80 tabular-nums">
                    <MessageSquare className="h-3 w-3 text-emerald-500 shrink-0" />
                    {client._count.conversations}
                  </span>
                </div>

                {/* Tokens */}
                <div className="text-right">
                  {client.totalTokens > 0 ? (
                    <span className="inline-flex items-center justify-end gap-1 text-xs text-foreground/85 tabular-nums">
                      <Zap className="h-3 w-3 text-amber-500 shrink-0" />
                      {formatTokens(client.totalTokens)}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground/60">—</span>
                  )}
                </div>

                {/* Cost */}
                <div className="text-right">
                  {client.totalCostCents > 0 ? (
                    <span className="text-xs text-foreground/85 tabular-nums">
                      {formatCostCents(client.totalCostCents)}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground/60">—</span>
                  )}
                </div>

                {/* Arrow */}
                <div className="hidden md:flex justify-end">
                  <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/40 group-hover:text-primary group-hover:translate-x-0.5 transition-all" />
                </div>
              </Link>
            ))}
          </div>

          {/* Footer totals */}
          {filtered.length > 1 && (
            <div className="hidden md:grid grid-cols-[1fr_80px_80px_80px_110px_110px_44px] gap-4 px-5 py-3 items-center bg-muted/30 border-t border-border/60">
              <span className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground font-semibold">
                {filtered.length} client{filtered.length !== 1 ? 's' : ''}
              </span>
              <span />
              <span />
              <span className="text-center text-xs font-semibold text-foreground/85 tabular-nums">
                {totals.convos}
              </span>
              <span className="text-right text-xs font-semibold text-foreground/85 tabular-nums flex items-center justify-end gap-1">
                {totals.tokens > 0 && <Zap className="h-3 w-3 text-amber-500 shrink-0" />}
                {totals.tokens > 0 ? formatTokens(totals.tokens) : '—'}
              </span>
              <span className="text-right text-xs font-semibold text-foreground/85 tabular-nums">
                {totals.cost > 0 ? formatCostCents(totals.cost) : '—'}
              </span>
              <span />
            </div>
          )}
        </Card>
      )}
    </div>
  )
}
