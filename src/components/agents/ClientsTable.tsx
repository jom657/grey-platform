'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { ArrowRight, Bot, BookOpen, MessageSquare, Zap, Search, ExternalLink } from 'lucide-react'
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

function timeAgo(date: Date) {
  const diff = (Date.now() - new Date(date).getTime()) / 1000
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d ago`
  return new Date(date).toLocaleDateString()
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
      <div
        className="rounded-2xl py-24 text-center"
        style={{ background: 'rgba(255,255,255,0.02)', border: '1px dashed rgba(255,255,255,0.07)' }}
      >
        <div
          className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4"
          style={{ background: 'rgba(124,58,237,0.12)' }}
        >
          <Bot className="w-7 h-7 text-violet-400/60" />
        </div>
        <p className="text-sm text-white/30 mb-1">No clients yet</p>
        <p className="text-xs text-white/20">Create your first client to get started</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Summary strip */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'Total Agents', value: clients.reduce((s, c) => s + c._count.agents, 0).toLocaleString(), icon: Bot, color: '#7c3aed', bg: 'rgba(124,58,237,0.1)' },
          { label: 'Total Tokens Used', value: formatTokens(totals.tokens), icon: Zap, color: '#f59e0b', bg: 'rgba(245,158,11,0.1)' },
          { label: 'Total AI Cost', value: totals.cost > 0 ? formatCostCents(totals.cost) : '$0.00', icon: Zap, color: '#a78bfa', bg: 'rgba(167,139,250,0.1)' },
        ].map(({ label, value, icon: Icon, color, bg }) => (
          <div
            key={label}
            className="rounded-2xl px-5 py-4"
            style={{ background: 'rgba(255,255,255,0.025)', border: '1px solid rgba(255,255,255,0.06)' }}
          >
            <div className="flex items-center gap-2 mb-2">
              <div className="w-6 h-6 rounded-lg flex items-center justify-center" style={{ background: bg }}>
                <Icon className="w-3.5 h-3.5" style={{ color }} />
              </div>
              <span className="text-[11px] font-medium uppercase tracking-wider text-white/30">{label}</span>
            </div>
            <p className="text-2xl font-bold text-white tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      {/* Search */}
      <div className="relative max-w-xs">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/25 pointer-events-none" />
        <Input
          placeholder="Search clients…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-8 h-8 text-sm bg-white/[0.03] border-white/10 text-white placeholder:text-white/25 focus-visible:ring-violet-500/40"
        />
      </div>

      {/* Table */}
      {filtered.length === 0 ? (
        <div
          className="rounded-2xl py-12 text-center"
          style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          <p className="text-sm text-white/30">No clients match &ldquo;{search}&rdquo;</p>
        </div>
      ) : (
        <div className="rounded-2xl overflow-hidden" style={{ border: '1px solid rgba(255,255,255,0.07)' }}>
          {/* Header */}
          <div
            className="grid grid-cols-[1fr_80px_80px_80px_110px_110px_44px] gap-4 px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-white/25"
            style={{ background: 'rgba(255,255,255,0.03)', borderBottom: '1px solid rgba(255,255,255,0.06)' }}
          >
            <span>Client</span>
            <span className="text-center">Agents</span>
            <span className="text-center">KB Docs</span>
            <span className="text-center">Convos</span>
            <span className="text-right">Tokens</span>
            <span className="text-right">Cost</span>
            <span />
          </div>

          {/* Rows */}
          <div className="divide-y divide-white/[0.04]">
            {filtered.map((client) => (
              <Link
                key={client.id}
                href={`/agents/clients/${client.id}`}
                className="grid grid-cols-[1fr_80px_80px_80px_110px_110px_44px] gap-4 px-5 py-4 items-center group hover:bg-white/[0.025] transition-colors"
              >
                {/* Client identity */}
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-8 h-8 rounded-xl flex items-center justify-center text-sm font-bold shrink-0 select-none"
                    style={{
                      background: client.primaryColor
                        ? `${client.primaryColor}22`
                        : 'rgba(124,58,237,0.15)',
                      color: client.primaryColor ?? '#a78bfa',
                      border: `1px solid ${client.primaryColor ? `${client.primaryColor}33` : 'rgba(124,58,237,0.2)'}`,
                    }}
                  >
                    {client.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white/85 group-hover:text-white transition-colors truncate">
                      {client.name}
                    </p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      {client.slogan ? (
                        <p className="text-xs text-white/30 truncate">{client.slogan}</p>
                      ) : client.websiteUrl ? (
                        <p className="text-xs text-white/25 truncate flex items-center gap-1">
                          <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                          {client.websiteUrl.replace(/^https?:\/\//, '')}
                        </p>
                      ) : (
                        <p className="text-xs text-white/20 italic">No description</p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Agents */}
                <div className="text-center">
                  <span className="inline-flex items-center justify-center gap-1 text-xs text-white/50">
                    <Bot className="w-3 h-3 text-violet-400/60 shrink-0" />
                    {client._count.agents}
                  </span>
                </div>

                {/* KB Docs */}
                <div className="text-center">
                  <span className="inline-flex items-center justify-center gap-1 text-xs text-white/50">
                    <BookOpen className="w-3 h-3 text-sky-400/60 shrink-0" />
                    {client._count.documents}
                  </span>
                </div>

                {/* Conversations */}
                <div className="text-center">
                  <span className="inline-flex items-center justify-center gap-1 text-xs text-white/50">
                    <MessageSquare className="w-3 h-3 text-emerald-400/60 shrink-0" />
                    {client._count.conversations}
                  </span>
                </div>

                {/* Tokens */}
                <div className="text-right">
                  {client.totalTokens > 0 ? (
                    <span className="inline-flex items-center justify-end gap-1 text-xs text-white/55 tabular-nums">
                      <Zap className="w-3 h-3 text-amber-500/60 shrink-0" />
                      {formatTokens(client.totalTokens)}
                    </span>
                  ) : (
                    <span className="text-xs text-white/20">—</span>
                  )}
                </div>

                {/* Cost */}
                <div className="text-right">
                  {client.totalCostCents > 0 ? (
                    <span className="text-xs text-white/50 tabular-nums">
                      {formatCostCents(client.totalCostCents)}
                    </span>
                  ) : (
                    <span className="text-xs text-white/20">—</span>
                  )}
                </div>

                {/* Arrow */}
                <div className="flex justify-end">
                  <ArrowRight className="w-3.5 h-3.5 text-white/15 group-hover:text-violet-400 group-hover:translate-x-0.5 transition-all" />
                </div>
              </Link>
            ))}
          </div>

          {/* Footer totals */}
          {filtered.length > 1 && (
            <div
              className="grid grid-cols-[1fr_80px_80px_80px_110px_110px_44px] gap-4 px-5 py-3 items-center"
              style={{ background: 'rgba(255,255,255,0.02)', borderTop: '1px solid rgba(255,255,255,0.06)' }}
            >
              <span className="text-xs text-white/25 font-semibold">
                {filtered.length} client{filtered.length !== 1 ? 's' : ''}
              </span>
              <span />
              <span />
              <span className="text-center text-xs font-semibold text-white/40 tabular-nums">
                {totals.convos}
              </span>
              <span className="text-right text-xs font-semibold text-white/40 tabular-nums flex items-center justify-end gap-1">
                {totals.tokens > 0 && <Zap className="w-3 h-3 text-amber-500/50 shrink-0" />}
                {totals.tokens > 0 ? formatTokens(totals.tokens) : '—'}
              </span>
              <span className="text-right text-xs font-semibold text-white/40 tabular-nums">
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
