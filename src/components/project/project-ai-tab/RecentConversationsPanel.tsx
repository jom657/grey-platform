import Link from 'next/link'
import { Card } from '@/components/ui/card'
import { MessageSquare, ArrowRight } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'

interface Conversation {
  id: string
  title: string | null
  summary: string | null
  updatedAt: Date
  agent: { id: string; name: string; isBuiltIn: boolean } | null
}

interface Props {
  conversations: Conversation[]
  clientId: string
}

export function RecentConversationsPanel({ conversations, clientId }: Props) {
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-3">
        <MessageSquare className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Recent Conversations
        </h3>
        <div className="flex-1 h-px bg-border/60" />
        <p className="text-[11px] text-muted-foreground tabular-nums">
          {conversations.length}
        </p>
      </div>
      <Card className="!py-0 overflow-hidden">
        {conversations.length === 0 ? (
          <div className="p-6 text-center text-sm text-muted-foreground">
            No conversations from this project yet. Open an agent above to start one.
          </div>
        ) : (
          <ul className="divide-y divide-border/50">
            {conversations.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/agents/clients/${clientId}/conversations/${c.id}`}
                  className="w-full px-4 py-3 text-left flex items-start gap-3 hover:bg-muted/30 transition-colors"
                >
                  <MessageSquare className="h-4 w-4 text-muted-foreground/60 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-sm truncate">
                      {c.title ?? 'Untitled conversation'}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {c.agent?.name ?? 'Unknown agent'} ·{' '}
                      {formatDistanceToNow(c.updatedAt, { addSuffix: true })}
                    </p>
                    {c.summary && (
                      <p className="text-[12px] text-muted-foreground/80 line-clamp-1 mt-0.5">
                        {c.summary}
                      </p>
                    )}
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground/40 shrink-0 mt-0.5" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  )
}
