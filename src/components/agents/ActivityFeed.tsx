import Link from 'next/link'
import { Zap, MessageSquare, FileText, Brain } from 'lucide-react'
import type { ActivityEvent } from '@/actions/agents/activity'

const TYPE_CONFIG = {
  skill_run:    { icon: Zap,           chip: 'bg-amber-500/12 text-amber-500 ring-amber-500/25' },
  conversation: { icon: MessageSquare, chip: 'bg-primary/12 text-primary ring-primary/25' },
  document:     { icon: FileText,      chip: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25' },
  memory:       { icon: Brain,         chip: 'bg-rose-500/12 text-rose-500 ring-rose-500/25' },
}

const STATUS_COLORS: Record<string, string> = {
  COMPLETED:  'text-emerald-500',
  FAILED:     'text-rose-500',
  RUNNING:    'text-primary',
  QUEUED:     'text-muted-foreground',
  CANCELLED:  'text-amber-500',
  READY:      'text-emerald-500',
  PROCESSING: 'text-primary',
}

function timeAgo(date: Date): string {
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000)
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86400)}d ago`
}

interface Props {
  events: ActivityEvent[]
}

export function ActivityFeed({ events }: Props) {
  if (events.length === 0) {
    return (
      <p className="text-xs text-center py-6 text-muted-foreground">
        No activity yet.
      </p>
    )
  }

  return (
    <div className="space-y-0">
      {events.map((event, i) => {
        const cfg = TYPE_CONFIG[event.type] ?? TYPE_CONFIG.conversation
        const { icon: Icon } = cfg
        const isLast = i === events.length - 1

        const content = (
          <div className="flex-1 min-w-0 pb-3.5">
            <div className="flex items-baseline gap-2 min-w-0">
              <span className="text-xs font-medium truncate text-foreground/85">
                {event.label}
              </span>
              {event.status && (
                <span
                  className={`text-[10px] shrink-0 font-semibold uppercase tracking-wide ${
                    STATUS_COLORS[event.status] ?? 'text-muted-foreground'
                  }`}
                >
                  {event.status.toLowerCase()}
                </span>
              )}
            </div>
            {event.detail && (
              <p className="text-[11px] mt-0.5 truncate text-muted-foreground">
                {event.detail}
              </p>
            )}
          </div>
        )

        return (
          <div key={event.id} className="flex gap-3">
            {/* Icon + connector line */}
            <div className="flex flex-col items-center shrink-0">
              <div className={`h-5 w-5 rounded-full flex items-center justify-center shrink-0 ring-1 ring-inset ${cfg.chip}`}>
                <Icon className="h-2.5 w-2.5" />
              </div>
              {!isLast && (
                <div className="w-px flex-1 mt-1 bg-border/60" />
              )}
            </div>

            {/* Content */}
            <div className="flex flex-1 min-w-0 gap-2 items-start">
              {event.href ? (
                <Link href={event.href} className="flex-1 min-w-0 hover:opacity-75 transition-opacity">
                  {content}
                </Link>
              ) : (
                <div className="flex-1 min-w-0">{content}</div>
              )}
              <span className="text-[10px] shrink-0 mt-0.5 whitespace-nowrap text-muted-foreground/80">
                {timeAgo(event.createdAt)}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
