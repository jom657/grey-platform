'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'
import { ExternalLink, Check, X, Sparkles } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { setMentionStatus, createTaskFromMention } from '@/actions/automations'
import { formatDistanceToNow } from 'date-fns'

type Mention = {
  id: string
  platform: string
  threadUrl: string
  snippet: string
  service: string | null
  city: string | null
  foundAt: Date
  status: string
  clientAccount: { businessName: string }
}

export function MentionCard({ mention, onChange }: { mention: Mention; onChange: () => void }) {
  const [pending, start] = useTransition()
  const isReddit = mention.platform === 'REDDIT'

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const res = await fn()
      if (!res.ok) {
        toast.error(res.error ?? 'Failed')
        return
      }
      onChange()
    })

  return (
    <Card className="!py-0 overflow-hidden">
      <div className="p-4">
        <div className="flex items-center gap-2 flex-wrap mb-2">
          <span className="text-[13px] font-medium">{mention.clientAccount.businessName}</span>
          <span className="text-[12px] text-muted-foreground">
            {isReddit ? 'Reddit' : 'Facebook group'} ·{' '}
            {formatDistanceToNow(new Date(mention.foundAt), { addSuffix: true })}
          </span>
          {mention.service && (
            <span className="ml-auto text-[11px] font-medium bg-primary/12 text-primary ring-1 ring-inset ring-primary/25 px-2 py-0.5 rounded-full">
              {mention.service}
            </span>
          )}
        </div>
        <p className="text-[14px] leading-relaxed mb-2">{mention.snippet}</p>
        {mention.city && (
          <p className="text-[12px] text-muted-foreground flex items-center gap-1.5 mb-3">
            <Sparkles className="h-3.5 w-3.5" /> matched in {mention.city}
          </p>
        )}
        <div className="flex gap-2 flex-wrap">
          <Button asChild size="sm" variant="outline" className="h-8 text-xs">
            <a href={mention.threadUrl} target="_blank" rel="noopener noreferrer">
              Open thread <ExternalLink className="h-3.5 w-3.5 ml-1" />
            </a>
          </Button>
          {mention.status !== 'ENGAGED' && (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              className="h-8 text-xs text-emerald-600 border-emerald-500/40"
              onClick={() => act(() => setMentionStatus(mention.id, 'ENGAGED'))}
            >
              Mark engaged <Check className="h-3.5 w-3.5 ml-1" />
            </Button>
          )}
          {mention.status !== 'DISMISSED' && (
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              className="h-8 text-xs text-muted-foreground"
              onClick={() => act(() => setMentionStatus(mention.id, 'DISMISSED'))}
            >
              Dismiss <X className="h-3.5 w-3.5 ml-1" />
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            className="h-8 text-xs"
            onClick={() =>
              act(async () => {
                const r = await createTaskFromMention(mention.id)
                if (r.ok) toast.success('Task created')
                return r
              })
            }
          >
            Create task
          </Button>
        </div>
      </div>
    </Card>
  )
}
