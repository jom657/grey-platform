'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Settings2, MessageSquare, Zap, Brain, BookOpen, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { deleteAgent } from '@/actions/agents/agents'
import type { Agent } from '@/types/agents'
import type { AgentUsageStat } from '@/actions/agents/agents'

// ── Formatters ────────────────────────────────────────────────────────────────

function fmtTokens(n: number): string {
  if (n === 0) return '—'
  if (n < 1_000) return String(n)
  if (n < 1_000_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return `${(n / 1_000_000).toFixed(2).replace(/\.00$/, '')}M`
}

function fmtCost(cents: number): string {
  if (cents === 0) return '—'
  if (cents < 1) return '< $0.01'
  const dollars = cents / 100
  if (dollars < 1) return `$${dollars.toFixed(2)}`
  if (dollars < 10) return `$${dollars.toFixed(2)}`
  return `$${dollars.toFixed(1)}`
}

function timeAgo(date: Date | null): string {
  if (!date) return '—'
  const s = Math.floor((Date.now() - new Date(date).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`
  return new Date(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// ── Provider label ────────────────────────────────────────────────────────────

const PROVIDER_STYLE: Record<string, { label: string; color: string; bg: string }> = {
  ANTHROPIC:   { label: 'Anthropic',  color: '#c4b5fd', bg: 'rgba(139,92,246,0.12)' },
  OPENAI:      { label: 'OpenAI',     color: '#86efac', bg: 'rgba(34,197,94,0.10)'  },
  OPENROUTER:  { label: 'OpenRouter', color: '#fdba74', bg: 'rgba(249,115,22,0.10)' },
}

// ── Component ─────────────────────────────────────────────────────────────────

interface Props {
  agents: Agent[]
  stats: AgentUsageStat[]
  clientId: string
}

export function AgentsTable({ agents, stats, clientId }: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [pendingDelete, setPendingDelete] = useState<Agent | null>(null)

  const statsMap = new Map(stats.map((s) => [s.agentId, s]))

  const handleDelete = () => {
    if (!pendingDelete) return
    startTransition(async () => {
      const result = await deleteAgent(pendingDelete.id)
      if (result && 'error' in result) {
        toast.error(result.error as string)
      } else {
        toast.success(`"${pendingDelete.name}" deleted`)
        router.refresh()
      }
      setPendingDelete(null)
    })
  }

  if (agents.length === 0) return null

  return (
    <div
      className="rounded-2xl overflow-hidden"
      style={{
        background: 'rgba(255,255,255,0.02)',
        border: '1px solid rgba(255,255,255,0.07)',
      }}
    >
      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs" style={{ borderCollapse: 'collapse' }}>
          {/* Header */}
          <thead>
            <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
              {['Agent', 'Model', 'Features', 'Convos', 'Tokens', 'Cost', 'Last Active', ''].map((h) => (
                <th
                  key={h}
                  className="text-left px-4 py-3 font-semibold uppercase tracking-widest whitespace-nowrap"
                  style={{ color: 'rgba(255,255,255,0.2)', fontSize: '10px', letterSpacing: '0.1em' }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {agents.map((agent, i) => {
              const s = statsMap.get(agent.id)
              const provider = PROVIDER_STYLE[agent.provider] ?? PROVIDER_STYLE.ANTHROPIC
              const isLast = i === agents.length - 1

              // Shorten model name: strip vendor prefix like "claude-", "gpt-", etc.
              const modelShort = agent.model
                .replace(/^(claude|gpt|meta-llama|mistralai|google)\//i, '')
                .replace(/^claude-/i, '')

              return (
                <tr
                  key={agent.id}
                  className="group transition-colors"
                  style={{
                    borderBottom: isLast ? 'none' : '1px solid rgba(255,255,255,0.04)',
                    cursor: 'default',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'rgba(124,58,237,0.04)'
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent'
                  }}
                >
                  {/* Agent name + emoji */}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-8 h-8 rounded-xl flex items-center justify-center text-base shrink-0"
                        style={{ background: 'rgba(124,58,237,0.15)' }}
                      >
                        {agent.avatarEmoji ?? '🤖'}
                      </div>
                      <div className="min-w-0">
                        <p
                          className="font-semibold truncate max-w-[160px]"
                          style={{ color: 'rgba(255,255,255,0.88)' }}
                        >
                          {agent.name}
                        </p>
                        <p
                          className="truncate max-w-[160px] mt-0.5"
                          style={{ color: 'rgba(255,255,255,0.3)', fontSize: '11px' }}
                        >
                          {agent.role}
                        </p>
                      </div>
                    </div>
                  </td>

                  {/* Provider + model */}
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex flex-col gap-1">
                      <span
                        className="px-2 py-0.5 rounded-md text-[10px] font-semibold w-fit"
                        style={{ background: provider.bg, color: provider.color }}
                      >
                        {provider.label}
                      </span>
                      <span
                        className="font-mono truncate max-w-[120px]"
                        style={{ color: 'rgba(255,255,255,0.35)', fontSize: '10px' }}
                        title={agent.model}
                      >
                        {modelShort}
                      </span>
                    </div>
                  </td>

                  {/* Feature chips */}
                  <td className="px-4 py-3">
                    <div className="flex gap-1.5 flex-wrap">
                      {agent.enableRag && (
                        <span
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium"
                          style={{ background: 'rgba(14,165,233,0.12)', color: '#38bdf8' }}
                          title="Knowledge Base (RAG)"
                        >
                          <BookOpen className="w-2.5 h-2.5" />
                          RAG
                        </span>
                      )}
                      {agent.enableMemory && (
                        <span
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium"
                          style={{ background: 'rgba(236,72,153,0.12)', color: '#f472b6' }}
                          title="Memory"
                        >
                          <Brain className="w-2.5 h-2.5" />
                          Mem
                        </span>
                      )}
                      {agent.enableToolUse && (
                        <span
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium"
                          style={{ background: 'rgba(245,158,11,0.12)', color: '#fbbf24' }}
                          title="Tool Use"
                        >
                          <Zap className="w-2.5 h-2.5" />
                          Tools
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Conversations */}
                  <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                    <span style={{ color: s?.conversationCount ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.18)' }}>
                      {s?.conversationCount ?? 0}
                    </span>
                  </td>

                  {/* Tokens */}
                  <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                    <span
                      className="font-mono"
                      style={{ color: s?.totalTokens ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.18)' }}
                    >
                      {fmtTokens(s?.totalTokens ?? 0)}
                    </span>
                  </td>

                  {/* Cost */}
                  <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                    <span
                      className="font-mono"
                      style={{
                        color: s?.totalCostCents
                          ? s.totalCostCents > 500
                            ? '#fbbf24'
                            : 'rgba(255,255,255,0.65)'
                          : 'rgba(255,255,255,0.18)',
                      }}
                    >
                      {fmtCost(s?.totalCostCents ?? 0)}
                    </span>
                  </td>

                  {/* Last active */}
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span style={{ color: 'rgba(255,255,255,0.28)' }}>
                      {timeAgo(s?.lastActive ?? null)}
                    </span>
                  </td>

                  {/* Actions */}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Link
                        href={`/agents/clients/${clientId}/agents/${agent.id}`}
                        className="w-7 h-7 flex items-center justify-center rounded-lg transition-colors"
                        style={{ color: 'rgba(255,255,255,0.3)' }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'rgba(124,58,237,0.2)'
                          e.currentTarget.style.color = '#c4b5fd'
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'transparent'
                          e.currentTarget.style.color = 'rgba(255,255,255,0.3)'
                        }}
                        title="Open chat"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </Link>
                      <Link
                        href={`/agents/clients/${clientId}/agents/${agent.id}/settings`}
                        className="w-7 h-7 flex items-center justify-center rounded-lg transition-colors"
                        style={{ color: 'rgba(255,255,255,0.3)' }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'rgba(255,255,255,0.06)'
                          e.currentTarget.style.color = 'rgba(255,255,255,0.7)'
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'transparent'
                          e.currentTarget.style.color = 'rgba(255,255,255,0.3)'
                        }}
                        title="Settings"
                      >
                        <Settings2 className="w-3.5 h-3.5" />
                      </Link>
                      <button
                        className="w-7 h-7 flex items-center justify-center rounded-lg transition-colors"
                        style={{ color: 'rgba(239,68,68,0.4)' }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'rgba(239,68,68,0.12)'
                          e.currentTarget.style.color = '#f87171'
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'transparent'
                          e.currentTarget.style.color = 'rgba(239,68,68,0.4)'
                        }}
                        onClick={() => setPendingDelete(agent)}
                        disabled={isPending}
                        title="Delete agent"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Delete confirmation dialog */}
      <AlertDialog open={!!pendingDelete} onOpenChange={(open) => { if (!open) setPendingDelete(null) }}>
        <AlertDialogContent
          style={{
            background: '#0f0f12',
            border: '1px solid rgba(255,255,255,0.1)',
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle style={{ color: 'rgba(255,255,255,0.9)' }}>
              Delete &ldquo;{pendingDelete?.name}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription style={{ color: 'rgba(255,255,255,0.4)' }}>
              This will permanently delete the agent, all its conversations, and associated data.
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              style={{
                background: 'rgba(255,255,255,0.05)',
                border: '1px solid rgba(255,255,255,0.1)',
                color: 'rgba(255,255,255,0.6)',
              }}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={isPending}
              style={{
                background: 'rgba(239,68,68,0.15)',
                border: '1px solid rgba(239,68,68,0.3)',
                color: '#f87171',
              }}
            >
              {isPending ? 'Deleting…' : 'Delete agent'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
