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
import { Card } from '@/components/ui/card'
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

const PROVIDER_STYLE: Record<string, { label: string; chip: string }> = {
  ANTHROPIC:  { label: 'Anthropic',  chip: 'bg-primary/12 text-primary ring-primary/25' },
  OPENAI:     { label: 'OpenAI',     chip: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25' },
  OPENROUTER: { label: 'OpenRouter', chip: 'bg-amber-500/12 text-amber-500 ring-amber-500/25' },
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
    <Card className="!py-0 overflow-hidden">
      <div className="overflow-x-auto scroll-modern">
        <table className="w-full text-xs">
          {/* Header */}
          <thead className="bg-muted/40 border-b border-border/60">
            <tr>
              {['Agent', 'Model', 'Features', 'Convos', 'Tokens', 'Cost', 'Last Active', ''].map((h) => (
                <th
                  key={h}
                  className="text-left px-4 py-2.5 font-semibold uppercase tracking-[0.1em] whitespace-nowrap text-[10px] text-muted-foreground/90"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>

          <tbody className="divide-y divide-border/50">
            {agents.map((agent) => {
              const s = statsMap.get(agent.id)
              const provider = PROVIDER_STYLE[agent.provider] ?? PROVIDER_STYLE.ANTHROPIC

              const modelShort = agent.model
                .replace(/^(claude|gpt|meta-llama|mistralai|google)\//i, '')
                .replace(/^claude-/i, '')

              return (
                <tr key={agent.id} className="group hover:bg-muted/30 transition-colors">
                  {/* Agent name + emoji */}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl text-base shrink-0 bg-primary/12 ring-1 ring-inset ring-primary/20">
                        {agent.avatarEmoji ?? '🤖'}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold truncate max-w-[160px] text-foreground">
                          {agent.name}
                        </p>
                        <p className="truncate max-w-[160px] mt-0.5 text-[11px] text-muted-foreground">
                          {agent.role}
                        </p>
                      </div>
                    </div>
                  </td>

                  {/* Provider + model */}
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex flex-col gap-1">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold w-fit ring-1 ring-inset ${provider.chip}`}
                      >
                        {provider.label}
                      </span>
                      <span
                        className="font-mono truncate max-w-[120px] text-[10px] text-muted-foreground"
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
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-accent/12 text-accent ring-1 ring-inset ring-accent/20"
                          title="Knowledge Base (RAG)"
                        >
                          <BookOpen className="h-2.5 w-2.5" />
                          RAG
                        </span>
                      )}
                      {agent.enableMemory && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-500/12 text-rose-500 ring-1 ring-inset ring-rose-500/20"
                          title="Memory"
                        >
                          <Brain className="h-2.5 w-2.5" />
                          Mem
                        </span>
                      )}
                      {agent.enableToolUse && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/12 text-amber-500 ring-1 ring-inset ring-amber-500/20"
                          title="Tool Use"
                        >
                          <Zap className="h-2.5 w-2.5" />
                          Tools
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Conversations */}
                  <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                    <span className={s?.conversationCount ? 'text-foreground/85' : 'text-muted-foreground/60'}>
                      {s?.conversationCount ?? 0}
                    </span>
                  </td>

                  {/* Tokens */}
                  <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                    <span className={`font-mono ${s?.totalTokens ? 'text-foreground/85' : 'text-muted-foreground/60'}`}>
                      {fmtTokens(s?.totalTokens ?? 0)}
                    </span>
                  </td>

                  {/* Cost */}
                  <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                    <span
                      className={`font-mono ${
                        s?.totalCostCents
                          ? s.totalCostCents > 500
                            ? 'text-amber-500'
                            : 'text-foreground/85'
                          : 'text-muted-foreground/60'
                      }`}
                    >
                      {fmtCost(s?.totalCostCents ?? 0)}
                    </span>
                  </td>

                  {/* Last active */}
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className="text-muted-foreground">
                      {timeAgo(s?.lastActive ?? null)}
                    </span>
                  </td>

                  {/* Actions */}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Link
                        href={`/agents/clients/${clientId}/agents/${agent.id}`}
                        className="h-7 w-7 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-primary/12 hover:text-primary transition-colors"
                        title="Open chat"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                      </Link>
                      <Link
                        href={`/agents/clients/${clientId}/agents/${agent.id}/settings`}
                        className="h-7 w-7 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                        title="Settings"
                      >
                        <Settings2 className="h-3.5 w-3.5" />
                      </Link>
                      <button
                        className="h-7 w-7 flex items-center justify-center rounded-lg text-rose-500/60 hover:bg-rose-500/12 hover:text-rose-500 transition-colors"
                        onClick={() => setPendingDelete(agent)}
                        disabled={isPending}
                        title="Delete agent"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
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
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete &ldquo;{pendingDelete?.name}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the agent, all its conversations, and associated data.
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={isPending}
              className="bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 border border-rose-500/30"
            >
              {isPending ? 'Deleting…' : 'Delete agent'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
