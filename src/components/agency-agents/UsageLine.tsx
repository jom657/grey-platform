// What one reply used: tokens, steps, time and (for our team) cost. Under a reply of the AI agent and of
// our website agent.
import type { ChatMessageView } from '@/lib/agency-agents/chat-read'
import { formatCost, formatDuration, formatTokens } from '@/lib/ai-usage/format'

export function UsageLine({ usage }: { usage: NonNullable<ChatMessageView['usage']> }) {
  const parts = [`${formatTokens(usage.tokens)} tokens`]
  if (usage.steps !== null && usage.steps > 0) parts.push(`${usage.steps} ${usage.steps === 1 ? 'step' : 'steps'}`)
  if (usage.seconds !== null) parts.push(formatDuration(usage.seconds))
  if (usage.costUsd !== undefined) parts.push(formatCost(usage.costUsd))
  const title = `Input ${formatTokens(usage.inputTokens)} · Output ${formatTokens(usage.outputTokens)} · Cache writes ${formatTokens(usage.cacheWrites)} · Cache reads ${formatTokens(usage.cacheReads)}`
  return (
    <p className="px-1 text-xs text-muted-foreground" title={title}>
      {parts.join(' · ')}
    </p>
  )
}
