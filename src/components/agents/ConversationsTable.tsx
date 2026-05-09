'use client'

import { useState, useMemo, useTransition } from 'react'
import Link from 'next/link'
import { MessageSquare, Search, Zap, ExternalLink, Sparkles, Trash2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import type { ConversationRow } from '@/actions/agents/conversations'
import { deleteConversation } from '@/actions/agents/conversations'
import { formatCostCents } from '@/lib/agents/cost-calculator'
import { toast } from 'sonner'

interface Props {
  clientId: string
  conversations: ConversationRow[]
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

export function ConversationsTable({ clientId, conversations }: Props) {
  const [search, setSearch] = useState('')
  const [agentFilter, setAgentFilter] = useState<string>('all')
  const [rows, setRows] = useState(conversations)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [, startTransition] = useTransition()

  const handleDelete = (id: string) => {
    if (!confirm('Delete this conversation? This cannot be undone.')) return
    setDeletingId(id)
    startTransition(async () => {
      try {
        await deleteConversation(id)
        setRows((prev) => prev.filter((c) => c.id !== id))
        toast.success('Conversation deleted')
      } catch {
        toast.error('Failed to delete conversation')
      } finally {
        setDeletingId(null)
      }
    })
  }

  // Unique agents for filter
  const agents = useMemo(() => {
    const map = new Map<string, { id: string; name: string; emoji: string | null; isBuiltIn: boolean }>()
    for (const c of rows) {
      if (!map.has(c.agentId)) map.set(c.agentId, { id: c.agentId, name: c.agentName, emoji: c.agentEmoji, isBuiltIn: c.isBuiltIn })
    }
    return Array.from(map.values())
  }, [rows])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return rows.filter((c) => {
      if (agentFilter !== 'all' && c.agentId !== agentFilter) return false
      if (q && !c.title?.toLowerCase().includes(q) && !c.agentName.toLowerCase().includes(q)) return false
      return true
    })
  }, [rows, search, agentFilter])

  const totals = useMemo(
    () => ({
      tokens: filtered.reduce((s, c) => s + c.totalTokens, 0),
      cost: filtered.reduce((s, c) => s + c.totalCostCents, 0),
      messages: filtered.reduce((s, c) => s + c.messageCount, 0),
    }),
    [filtered]
  )

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex items-center gap-3 flex-wrap">
        {/* Search */}
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
          <Input
            placeholder="Search conversations…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9 text-sm rounded-lg"
          />
        </div>

        {/* Agent filter */}
        {agents.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              onClick={() => setAgentFilter('all')}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ring-1 ring-inset ${
                agentFilter === 'all'
                  ? 'bg-primary text-primary-foreground ring-primary/40'
                  : 'bg-muted/40 text-muted-foreground ring-border/60 hover:bg-muted hover:text-foreground'
              }`}
            >
              All agents
            </button>
            {agents.map((a) => (
              <button
                key={a.id}
                onClick={() => setAgentFilter(agentFilter === a.id ? 'all' : a.id)}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ring-1 ring-inset ${
                  agentFilter === a.id
                    ? 'bg-primary text-primary-foreground ring-primary/40'
                    : 'bg-muted/40 text-muted-foreground ring-border/60 hover:bg-muted hover:text-foreground'
                }`}
              >
                {a.isBuiltIn ? <Sparkles className="h-3 w-3" /> : <span>{a.emoji ?? '🤖'}</span>}
                {a.isBuiltIn ? 'Client Assistant' : a.name}
              </button>
            ))}
          </div>
        )}

        {/* Count */}
        <span className="text-xs text-muted-foreground ml-auto shrink-0">
          {filtered.length} conversation{filtered.length !== 1 ? 's' : ''}
        </span>
      </div>

      {/* Table */}
      {filtered.length === 0 ? (
        <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-card dark:bg-[oklch(0.205_0.020_250)]">
          <div className="py-16 text-center">
            <MessageSquare className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">
              {rows.length === 0 ? 'No conversations yet.' : 'No results match your search.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]">
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
          <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl" />
          <span aria-hidden className="pointer-events-none absolute -bottom-24 -left-24 h-44 w-44 rounded-full bg-emerald-500/[0.04] blur-3xl" />

          {/* Header */}
          <div className="relative hidden md:grid grid-cols-[1fr_140px_80px_100px_100px_72px] gap-4 px-5 h-11 items-center text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground bg-gradient-to-b from-primary/[0.05] via-muted/30 to-transparent border-b border-border/50">
            <span>Conversation</span>
            <span>Agent</span>
            <span className="text-right">Messages</span>
            <span className="text-right">Tokens</span>
            <span className="text-right">Cost</span>
            <span />
          </div>

          {/* Rows */}
          <div className="relative">
            {filtered.map((conv) => (
              <div
                key={conv.id}
                className="group relative grid grid-cols-1 md:grid-cols-[1fr_140px_80px_100px_100px_72px] gap-3 md:gap-4 px-4 sm:px-5 py-3 md:h-[68px] items-center border-b border-border/30 last:border-0 transition-colors hover:bg-muted/30 after:content-[''] after:absolute after:left-0 after:top-1.5 after:bottom-1.5 after:w-[2px] after:rounded-r-full after:bg-gradient-to-b after:from-primary/0 after:via-primary after:to-primary/0 after:opacity-0 after:transition-opacity after:duration-300 hover:after:opacity-100 after:pointer-events-none after:z-[1]"
              >
                {/* Title */}
                <div className="min-w-0">
                  <p className="text-[13.5px] text-foreground truncate font-semibold group-hover:text-primary transition-colors leading-tight">
                    {conv.title ?? <span className="italic text-muted-foreground">Untitled</span>}
                  </p>
                  <p className="text-[11.5px] text-muted-foreground mt-1 leading-tight">{timeAgo(conv.updatedAt)}</p>
                </div>

                {/* Agent */}
                <div className="flex items-center gap-1.5 min-w-0">
                  {conv.isBuiltIn
                    ? <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
                    : <span className="text-sm shrink-0">{conv.agentEmoji ?? '🤖'}</span>
                  }
                  <span className={`text-xs truncate ${conv.isBuiltIn ? 'text-primary font-medium' : 'text-muted-foreground'}`}>
                    {conv.isBuiltIn ? 'Client Assistant' : conv.agentName}
                  </span>
                </div>

                {/* Messages */}
                <div className="text-right">
                  <span className="text-sm text-foreground/80 tabular-nums">{conv.messageCount}</span>
                </div>

                {/* Tokens */}
                <div className="text-right">
                  {conv.totalTokens > 0 ? (
                    <span className="text-sm text-foreground/80 tabular-nums inline-flex items-center justify-end gap-1">
                      <Zap className="h-3 w-3 text-amber-500 shrink-0" />
                      {formatTokens(conv.totalTokens)}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </div>

                {/* Cost */}
                <div className="text-right">
                  {conv.totalCostCents > 0 ? (
                    <span className="text-xs text-foreground/80 tabular-nums">
                      {formatCostCents(conv.totalCostCents)}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </div>

                {/* Actions */}
                <div className="relative z-10 flex items-center justify-end gap-1">
                  <Link
                    href={`/agents/clients/${clientId}/agents/${conv.agentId}?conversationId=${conv.id}`}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                    title="Open conversation"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                  <button
                    onClick={() => handleDelete(conv.id)}
                    disabled={deletingId === conv.id}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    title="Delete conversation"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Totals footer */}
          {filtered.length > 1 && (
            <div className="relative hidden md:grid grid-cols-[1fr_140px_80px_100px_100px_72px] gap-4 px-5 py-3 items-center bg-muted/30 border-t border-border/50">
              <span className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground font-semibold">
                Total ({filtered.length})
              </span>
              <span />
              <span className="text-right text-xs font-semibold text-foreground/85 tabular-nums">
                {totals.messages}
              </span>
              <span className="text-right text-xs font-semibold text-foreground/85 tabular-nums inline-flex items-center justify-end gap-1">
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
