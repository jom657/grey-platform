'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { ArrowRight, Bot, BookOpen, MessageSquare, Zap, Search, ExternalLink, DollarSign } from 'lucide-react'
import { Input } from '@/components/ui/input'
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
      <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_16px_36px_-18px_oklch(0_0_0_/_0.5)]">
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
        <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.08] blur-3xl" />
        <div className="relative flex flex-col items-center justify-center text-center py-20 px-6">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/12 text-primary mb-4 ring-1 ring-inset ring-primary/20">
            <Bot className="h-7 w-7" strokeWidth={1.8} />
          </div>
          <p className="text-base font-semibold text-foreground">No clients yet</p>
          <p className="text-sm text-muted-foreground mt-1">Create your first client to get started.</p>
        </div>
      </div>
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
          <div
            key={label}
            className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]"
          >
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
            <span aria-hidden className={`pointer-events-none absolute -top-14 -right-14 h-32 w-32 rounded-full blur-3xl opacity-60 ${glow}`} />
            <div className="relative px-5 py-4">
              <div className="flex items-center gap-2 mb-2">
                <div className={`flex h-7 w-7 items-center justify-center rounded-lg ring-1 ring-inset ${iconClass}`}>
                  <Icon className="h-3.5 w-3.5" />
                </div>
                <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">{label}</span>
              </div>
              <p className="text-[26px] font-bold tabular-nums tracking-tight text-foreground">{value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Search */}
      <div className="relative max-w-xs">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
        <Input
          placeholder="Search clients…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-8 h-9 text-sm rounded-lg"
        />
      </div>

      {/* Table */}
      {filtered.length === 0 ? (
        <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-card dark:bg-[oklch(0.205_0.020_250)]">
          <div className="py-12 text-center">
            <p className="text-sm text-muted-foreground">No clients match &ldquo;{search}&rdquo;</p>
          </div>
        </div>
      ) : (
        <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]">
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
          <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl" />
          <span aria-hidden className="pointer-events-none absolute -bottom-24 -left-24 h-44 w-44 rounded-full bg-cyan-500/[0.04] blur-3xl" />

          {/* Header */}
          <div className="relative hidden md:grid grid-cols-[1fr_80px_80px_80px_110px_110px_44px] gap-4 px-5 h-11 items-center text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground bg-gradient-to-b from-primary/[0.05] via-muted/30 to-transparent border-b border-border/50">
            <span>Client</span>
            <span className="text-center">Agents</span>
            <span className="text-center">KB Docs</span>
            <span className="text-center">Convos</span>
            <span className="text-right">Tokens</span>
            <span className="text-right">Cost</span>
            <span />
          </div>

          {/* Rows */}
          <div className="relative">
            {filtered.map((client) => (
              <Link
                key={client.id}
                href={`/agents/clients/${client.id}`}
                className="group relative grid grid-cols-1 md:grid-cols-[1fr_80px_80px_80px_110px_110px_44px] gap-3 md:gap-4 px-4 sm:px-5 py-3 md:h-[68px] items-center border-b border-border/30 last:border-0 transition-colors hover:bg-muted/30 after:content-[''] after:absolute after:left-0 after:top-1.5 after:bottom-1.5 after:w-[2px] after:rounded-r-full after:bg-gradient-to-b after:from-primary/0 after:via-primary after:to-primary/0 after:opacity-0 after:transition-opacity after:duration-300 hover:after:opacity-100 after:pointer-events-none after:z-[1]"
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
                    <p className="text-[13.5px] font-semibold text-foreground group-hover:text-primary transition-colors truncate leading-tight">
                      {client.name}
                    </p>
                    <div className="mt-1 flex items-center gap-1.5 leading-tight">
                      {client.slogan ? (
                        <p className="text-[11.5px] text-muted-foreground truncate">{client.slogan}</p>
                      ) : client.websiteUrl ? (
                        <p className="text-[11.5px] text-muted-foreground truncate flex items-center gap-1">
                          <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                          {client.websiteUrl.replace(/^https?:\/\//, '')}
                        </p>
                      ) : (
                        <p className="text-[11.5px] text-muted-foreground italic">No description</p>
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
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </div>

                {/* Cost */}
                <div className="text-right">
                  {client.totalCostCents > 0 ? (
                    <span className="text-xs text-foreground/85 tabular-nums">
                      {formatCostCents(client.totalCostCents)}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </div>

                {/* Arrow */}
                <div className="hidden md:flex justify-end">
                  <ArrowRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary group-hover:translate-x-0.5 transition-all" />
                </div>
              </Link>
            ))}
          </div>

          {/* Footer totals */}
          {filtered.length > 1 && (
            <div className="relative hidden md:grid grid-cols-[1fr_80px_80px_80px_110px_110px_44px] gap-4 px-5 py-3 items-center bg-muted/30 border-t border-border/50">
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
        </div>
      )}
    </div>
  )
}
