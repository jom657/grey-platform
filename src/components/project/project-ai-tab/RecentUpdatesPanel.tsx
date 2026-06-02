'use client'

import { useState } from 'react'
import { Card } from '@/components/ui/card'
import { Send, ChevronRight, AlertCircle, Mail } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { cn } from '@/lib/utils'

interface RecentUpdate {
  id: string
  kind: 'BULK_PROGRESS' | 'TASK_EMAIL'
  subject: string
  bodyMarkdown: string
  recipientEmail: string
  status: 'SENT' | 'FAILED'
  errorMessage: string | null
  sentAt: Date | null
  createdAt: Date
  triggeredBy: { name: string | null; image: string | null } | null
  taskLinks: { category: string; taskTitle: string }[]
}

interface Props {
  updates: RecentUpdate[]
}

export function RecentUpdatesPanel({ updates }: Props) {
  const [expanded, setExpanded] = useState<string | null>(null)
  if (updates.length === 0) {
    return (
      <section className="space-y-3">
        <div className="flex items-center gap-3">
          <Send className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Recent Updates
          </h3>
          <div className="flex-1 h-px bg-border/60" />
        </div>
        <Card className="!py-0 overflow-hidden">
          <div className="p-6 text-center text-sm text-muted-foreground">
            No client updates sent yet for this project.
          </div>
        </Card>
      </section>
    )
  }
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-3">
        <Send className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Recent Updates
        </h3>
        <div className="flex-1 h-px bg-border/60" />
        <p className="text-[11px] text-muted-foreground tabular-nums">{updates.length}</p>
      </div>
      <Card className="!py-0 overflow-hidden">
        <ul className="divide-y divide-border/50">
          {updates.map((u) => {
            const completedCount = u.taskLinks.filter((t) => t.category === 'completed').length
            const ongoingCount = u.taskLinks.filter((t) => t.category === 'ongoing').length
            const issueCount = u.taskLinks.filter((t) => t.category === 'issue').length
            const isOpen = expanded === u.id
            return (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => setExpanded(isOpen ? null : u.id)}
                  className={cn(
                    'w-full px-4 py-3 text-left flex items-start gap-3 hover:bg-muted/30 transition-colors',
                    u.status === 'FAILED' && 'bg-rose-500/5 hover:bg-rose-500/10'
                  )}
                >
                  <div className="shrink-0 mt-0.5">
                    {u.status === 'FAILED' ? (
                      <AlertCircle className="h-4 w-4 text-rose-500" />
                    ) : u.kind === 'TASK_EMAIL' ? (
                      <Mail className="h-4 w-4 text-sky-500" />
                    ) : (
                      <Send className="h-4 w-4 text-emerald-500" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-medium text-sm truncate">{u.subject}</p>
                      {u.status === 'FAILED' && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold ring-1 ring-inset bg-rose-500/12 text-rose-500 ring-rose-500/20">
                          Failed
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {u.sentAt
                        ? formatDistanceToNow(u.sentAt, { addSuffix: true })
                        : formatDistanceToNow(u.createdAt, { addSuffix: true })}{' '}
                      · {u.triggeredBy?.name ?? 'Unknown'}
                      {u.kind === 'TASK_EMAIL' && u.taskLinks[0]?.taskTitle
                        ? ` · task: ${u.taskLinks[0].taskTitle}`
                        : ` · ${u.taskLinks.length} task${u.taskLinks.length !== 1 ? 's' : ''} (${completedCount}✅ ${ongoingCount}🔧 ${issueCount}⚠️)`}
                    </p>
                  </div>
                  <ChevronRight
                    className={cn(
                      'h-4 w-4 text-muted-foreground shrink-0 transition-transform',
                      isOpen && 'rotate-90'
                    )}
                  />
                </button>
                {isOpen && (
                  <div className="px-4 pb-4 pt-1 border-t border-border/30 bg-muted/20">
                    <p className="text-[11px] text-muted-foreground mb-1">
                      To: {u.recipientEmail}
                    </p>
                    {u.errorMessage && (
                      <p className="text-[12px] text-rose-500 mb-2">{u.errorMessage}</p>
                    )}
                    <pre className="text-[12px] text-foreground/80 whitespace-pre-wrap break-words font-sans leading-relaxed">
                      {u.bodyMarkdown}
                    </pre>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </Card>
    </section>
  )
}
