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
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/30" />
          <Input
            placeholder="Search conversations…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-8 text-sm bg-white/03 border-white/10 text-white placeholder:text-white/30"
          />
        </div>

        {/* Agent filter */}
        {agents.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              onClick={() => setAgentFilter('all')}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                agentFilter === 'all'
                  ? 'bg-violet-600 text-white'
                  : 'bg-white/05 text-white/50 hover:bg-white/10 hover:text-white'
              }`}
            >
              All agents
            </button>
            {agents.map((a) => (
              <button
                key={a.id}
                onClick={() => setAgentFilter(agentFilter === a.id ? 'all' : a.id)}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${
                  agentFilter === a.id
                    ? 'bg-violet-600 text-white'
                    : 'bg-white/05 text-white/50 hover:bg-white/10 hover:text-white'
                }`}
              >
                {a.isBuiltIn ? <Sparkles className="w-3 h-3" /> : <span>{a.emoji ?? '🤖'}</span>}
                {a.isBuiltIn ? 'Client Assistant' : a.name}
              </button>
            ))}
          </div>
        )}

        {/* Count */}
        <span className="text-xs text-white/30 ml-auto shrink-0">
          {filtered.length} conversation{filtered.length !== 1 ? 's' : ''}
        </span>
      </div>

      {/* Table */}
      {filtered.length === 0 ? (
        <div
          className="rounded-2xl py-16 text-center"
          style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          <MessageSquare className="w-8 h-8 text-white/15 mx-auto mb-3" />
          <p className="text-sm text-white/30">
            {rows.length === 0 ? 'No conversations yet.' : 'No results match your search.'}
          </p>
        </div>
      ) : (
        <div
          className="rounded-2xl overflow-hidden"
          style={{ border: '1px solid rgba(255,255,255,0.07)' }}
        >
          {/* Header */}
          <div
            className="grid grid-cols-[1fr_140px_80px_100px_100px_72px] gap-4 px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-white/30"
            style={{ background: 'rgba(255,255,255,0.03)', borderBottom: '1px solid rgba(255,255,255,0.06)' }}
          >
            <span>Conversation</span>
            <span>Agent</span>
            <span className="text-right">Messages</span>
            <span className="text-right">Tokens</span>
            <span className="text-right">Cost</span>
            <span />
          </div>

          {/* Rows */}
          <div className="divide-y divide-white/[0.04]">
            {filtered.map((conv) => (
              <div
                key={conv.id}
                className="grid grid-cols-[1fr_140px_80px_100px_100px_72px] gap-4 px-5 py-3.5 items-center group hover:bg-white/[0.025] transition-colors"
              >
                {/* Title */}
                <div className="min-w-0">
                  <p className="text-sm text-white/80 truncate font-medium group-hover:text-white transition-colors">
                    {conv.title ?? <span className="italic text-white/30">Untitled</span>}
                  </p>
                  <p className="text-xs text-white/30 mt-0.5">{timeAgo(conv.updatedAt)}</p>
                </div>

                {/* Agent */}
                <div className="flex items-center gap-1.5 min-w-0">
                  {conv.isBuiltIn
                    ? <Sparkles className="w-3.5 h-3.5 shrink-0 text-violet-400" />
                    : <span className="text-sm shrink-0">{conv.agentEmoji ?? '🤖'}</span>
                  }
                  <span className={`text-xs truncate ${conv.isBuiltIn ? 'text-violet-400/80' : 'text-white/50'}`}>
                    {conv.isBuiltIn ? 'Client Assistant' : conv.agentName}
                  </span>
                </div>

                {/* Messages */}
                <div className="text-right">
                  <span className="text-sm text-white/60 tabular-nums">{conv.messageCount}</span>
                </div>

                {/* Tokens */}
                <div className="text-right">
                  {conv.totalTokens > 0 ? (
                    <span className="text-sm text-white/60 tabular-nums flex items-center justify-end gap-1">
                      <Zap className="w-3 h-3 text-amber-500/60 shrink-0" />
                      {formatTokens(conv.totalTokens)}
                    </span>
                  ) : (
                    <span className="text-xs text-white/20">—</span>
                  )}
                </div>

                {/* Cost */}
                <div className="text-right">
                  {conv.totalCostCents > 0 ? (
                    <span className="text-xs text-white/50 tabular-nums">
                      {formatCostCents(conv.totalCostCents)}
                    </span>
                  ) : (
                    <span className="text-xs text-white/20">—</span>
                  )}
                </div>

                {/* Actions */}
                <div className="flex items-center justify-end gap-1">
                  <Link
                    href={`/agents/clients/${clientId}/agents/${conv.agentId}?conversationId=${conv.id}`}
                    className="p-1.5 rounded-lg text-white/20 hover:text-violet-400 hover:bg-violet-500/10 transition-colors"
                    title="Open conversation"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                  <button
                    onClick={() => handleDelete(conv.id)}
                    disabled={deletingId === conv.id}
                    className="p-1.5 rounded-lg text-white/20 hover:text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    title="Delete conversation"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Totals footer */}
          {filtered.length > 1 && (
            <div
              className="grid grid-cols-[1fr_140px_80px_100px_100px_72px] gap-4 px-5 py-3 items-center"
              style={{
                background: 'rgba(255,255,255,0.03)',
                borderTop: '1px solid rgba(255,255,255,0.06)',
              }}
            >
              <span className="text-xs text-white/30 font-semibold">
                Total ({filtered.length})
              </span>
              <span />
              <span className="text-right text-xs font-semibold text-white/50 tabular-nums">
                {totals.messages}
              </span>
              <span className="text-right text-xs font-semibold text-white/50 tabular-nums flex items-center justify-end gap-1">
                {totals.tokens > 0 && <Zap className="w-3 h-3 text-amber-500/60 shrink-0" />}
                {totals.tokens > 0 ? formatTokens(totals.tokens) : '—'}
              </span>
              <span className="text-right text-xs font-semibold text-white/50 tabular-nums">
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
