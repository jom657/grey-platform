import Link from 'next/link'
import { Zap, MessageSquare, FileText, Brain } from 'lucide-react'
import type { ActivityEvent } from '@/actions/agents/activity'

const TYPE_CONFIG = {
  skill_run: { icon: Zap, color: 'text-amber-500' },
  conversation: { icon: MessageSquare, color: 'text-blue-500' },
  document: { icon: FileText, color: 'text-green-500' },
  memory: { icon: Brain, color: 'text-purple-500' },
}

const STATUS_COLORS: Record<string, string> = {
  COMPLETED: 'text-green-600 dark:text-green-400',
  FAILED: 'text-red-600 dark:text-red-400',
  RUNNING: 'text-blue-600 dark:text-blue-400',
  QUEUED: 'text-gray-500',
  CANCELLED: 'text-amber-600 dark:text-amber-400',
  READY: 'text-green-600 dark:text-green-400',
  PROCESSING: 'text-blue-600 dark:text-blue-400',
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
      <p className="text-sm text-muted-foreground text-center py-6">
        No activity yet.
      </p>
    )
  }

  return (
    <div className="space-y-0">
      {events.map((event, i) => {
        const { icon: Icon, color } = TYPE_CONFIG[event.type]
        const isLast = i === events.length - 1

        const content = (
          <div className={`flex gap-3 pb-4 ${!isLast ? 'border-l border-border ml-[11px] pl-5' : 'pl-[28px]'}`}>
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline gap-2">
                <span className="text-sm font-medium truncate">{event.label}</span>
                {event.status && (
                  <span className={`text-xs shrink-0 ${STATUS_COLORS[event.status] ?? 'text-muted-foreground'}`}>
                    {event.status.toLowerCase()}
                  </span>
                )}
              </div>
              {event.detail && (
                <p className="text-xs text-muted-foreground mt-0.5">{event.detail}</p>
              )}
            </div>
            <span className="text-xs text-muted-foreground shrink-0 mt-0.5">
              {timeAgo(event.createdAt)}
            </span>
          </div>
        )

        return (
          <div key={event.id} className="flex gap-3">
            <div className="flex flex-col items-center shrink-0">
              <div className={`w-6 h-6 rounded-full bg-muted flex items-center justify-center ${color}`}>
                <Icon className="w-3 h-3" />
              </div>
              {!isLast && <div className="w-px flex-1 bg-border mt-1" />}
            </div>
            {event.href ? (
              <Link href={event.href} className="flex-1 min-w-0 hover:opacity-80 transition-opacity">
                {content}
              </Link>
            ) : (
              <div className="flex-1 min-w-0">{content}</div>
            )}
          </div>
        )
      })}
    </div>
  )
}
