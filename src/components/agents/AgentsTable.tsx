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
    <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
      <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl" />
      <span aria-hidden className="pointer-events-none absolute -bottom-24 -left-24 h-44 w-44 rounded-full bg-cyan-500/[0.04] blur-3xl" />

      <div className="relative overflow-x-auto scroll-modern">
        <table className="w-full text-xs">
          {/* Header */}
          <thead>
            <tr className="relative bg-gradient-to-b from-primary/[0.05] via-muted/30 to-transparent border-b border-border/50 [&_th]:h-11 [&_th+th]:border-l [&_th+th]:border-foreground/[0.04]">
              {['Agent', 'Model', 'Features', 'Convos', 'Tokens', 'Cost', 'Last Active', ''].map((h) => (
                <th
                  key={h}
                  className="text-left px-4 font-semibold uppercase tracking-[0.08em] whitespace-nowrap text-[11px] text-muted-foreground"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {agents.map((agent) => {
              const s = statsMap.get(agent.id)
              const provider = PROVIDER_STYLE[agent.provider] ?? PROVIDER_STYLE.ANTHROPIC

              const modelShort = agent.model
                .replace(/^(claude|gpt|meta-llama|mistralai|google)\//i, '')
                .replace(/^claude-/i, '')

              return (
                <tr
                  key={agent.id}
                  className="group relative h-[68px] border-b border-border/30 last:border-0 transition-colors hover:bg-muted/30 after:content-[''] after:absolute after:left-0 after:top-1.5 after:bottom-1.5 after:w-[2px] after:rounded-r-full after:bg-gradient-to-b after:from-primary/0 after:via-primary after:to-primary/0 after:opacity-0 after:transition-opacity after:duration-300 hover:after:opacity-100 after:pointer-events-none after:z-[1]"
                >
                  {/* Agent name + emoji */}
                  <td className="px-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl text-base shrink-0 bg-primary/12 ring-1 ring-inset ring-primary/20">
                        {agent.avatarEmoji ?? '🤖'}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold truncate max-w-[160px] text-foreground leading-tight">
                          {agent.name}
                        </p>
                        <p className="truncate max-w-[160px] mt-0.5 text-[11px] text-muted-foreground leading-tight">
                          {agent.role}
                        </p>
                      </div>
                    </div>
                  </td>

                  {/* Provider + model */}
                  <td className="px-4 whitespace-nowrap">
                    <div className="flex flex-col gap-1">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold w-fit ring-1 ring-inset ${provider.chip}`}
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
                  <td className="px-4">
                    <div className="flex gap-1.5 flex-wrap">
                      {agent.enableRag && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/12 text-accent ring-1 ring-inset ring-accent/25"
                          title="Knowledge Base (RAG)"
                        >
                          <BookOpen className="h-2.5 w-2.5" />
                          RAG
                        </span>
                      )}
                      {agent.enableMemory && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-1 ring-inset ring-rose-500/25"
                          title="Memory"
                        >
                          <Brain className="h-2.5 w-2.5" />
                          Mem
                        </span>
                      )}
                      {agent.enableToolUse && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25"
                          title="Tool Use"
                        >
                          <Zap className="h-2.5 w-2.5" />
                          Tools
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Conversations */}
                  <td className="px-4 whitespace-nowrap tabular-nums">
                    <span className={s?.conversationCount ? 'text-foreground/85' : 'text-muted-foreground'}>
                      {s?.conversationCount ?? 0}
                    </span>
                  </td>

                  {/* Tokens */}
                  <td className="px-4 whitespace-nowrap tabular-nums">
                    <span className={`font-mono ${s?.totalTokens ? 'text-foreground/85' : 'text-muted-foreground'}`}>
                      {fmtTokens(s?.totalTokens ?? 0)}
                    </span>
                  </td>

                  {/* Cost */}
                  <td className="px-4 whitespace-nowrap tabular-nums">
                    <span
                      className={`font-mono ${
                        s?.totalCostCents
                          ? s.totalCostCents > 500
                            ? 'text-amber-600 dark:text-amber-300'
                            : 'text-foreground/85'
                          : 'text-muted-foreground'
                      }`}
                    >
                      {fmtCost(s?.totalCostCents ?? 0)}
                    </span>
                  </td>

                  {/* Last active */}
                  <td className="px-4 whitespace-nowrap">
                    <span className="text-muted-foreground">
                      {timeAgo(s?.lastActive ?? null)}
                    </span>
                  </td>

                  {/* Actions */}
                  <td className="relative z-10 px-4">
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
    </div>
  )
}
