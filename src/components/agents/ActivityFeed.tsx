import Link from 'next/link'
import { Zap, MessageSquare, FileText, Brain } from 'lucide-react'
import type { ActivityEvent } from '@/actions/agents/activity'

const TYPE_CONFIG = {
  skill_run:    { icon: Zap,          bg: 'rgba(245,158,11,0.15)',  color: '#fbbf24' },
  conversation: { icon: MessageSquare, bg: 'rgba(59,130,246,0.15)', color: '#60a5fa' },
  document:     { icon: FileText,      bg: 'rgba(16,185,129,0.15)', color: '#34d399' },
  memory:       { icon: Brain,         bg: 'rgba(139,92,246,0.15)', color: '#a78bfa' },
}

const STATUS_COLORS: Record<string, string> = {
  COMPLETED:  '#34d399',
  FAILED:     '#f87171',
  RUNNING:    '#60a5fa',
  QUEUED:     'rgba(255,255,255,0.3)',
  CANCELLED:  '#fbbf24',
  READY:      '#34d399',
  PROCESSING: '#60a5fa',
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
      <p className="text-xs text-center py-6" style={{ color: 'rgba(255,255,255,0.2)' }}>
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
              <span
                className="text-xs font-medium truncate"
                style={{ color: 'rgba(255,255,255,0.75)' }}
              >
                {event.label}
              </span>
              {event.status && (
                <span
                  className="text-[10px] shrink-0 font-medium"
                  style={{ color: STATUS_COLORS[event.status] ?? 'rgba(255,255,255,0.3)' }}
                >
                  {event.status.toLowerCase()}
                </span>
              )}
            </div>
            {event.detail && (
              <p className="text-[11px] mt-0.5 truncate" style={{ color: 'rgba(255,255,255,0.3)' }}>
                {event.detail}
              </p>
            )}
          </div>
        )

        return (
          <div key={event.id} className="flex gap-3">
            {/* Icon + connector line */}
            <div className="flex flex-col items-center shrink-0">
              <div
                className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
                style={{ background: cfg.bg }}
              >
                <Icon className="w-2.5 h-2.5" style={{ color: cfg.color }} />
              </div>
              {!isLast && (
                <div className="w-px flex-1 mt-1" style={{ background: 'rgba(255,255,255,0.06)' }} />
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
              <span
                className="text-[10px] shrink-0 mt-0.5 whitespace-nowrap"
                style={{ color: 'rgba(255,255,255,0.2)' }}
              >
                {timeAgo(event.createdAt)}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
