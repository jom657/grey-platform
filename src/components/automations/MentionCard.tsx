'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'
import {
  ExternalLink,
  Check,
  X,
  MapPin,
  ListPlus,
  MessageSquare,
  MessageCircle,
  Facebook,
} from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { setMentionStatus, createTaskFromMention } from '@/actions/automations'
import { formatDistanceToNow } from 'date-fns'

// Platform identity colors (brand hexes, used only as scannability accents —
// a thin left bar + a chip — so they read in both light and dark).
export const PLATFORM_META: Record<
  string,
  { label: string; color: string; Icon: typeof MessageSquare }
> = {
  REDDIT: { label: 'Reddit', color: '#ff4500', Icon: MessageSquare },
  FACEBOOK_GROUP: { label: 'Facebook', color: '#1877f2', Icon: Facebook },
}

type Mention = {
  id: string
  platform: string
  threadUrl: string
  snippet: string
  service: string | null
  city: string | null
  foundAt: Date
  status: string
  whatsappSentAt: Date | null
  clientAccount: { businessName: string }
}

export function MentionCard({ mention, onChange }: { mention: Mention; onChange: () => void }) {
  const [pending, start] = useTransition()
  const meta = PLATFORM_META[mention.platform] ?? PLATFORM_META.REDDIT
  const Icon = meta.Icon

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
    <Card className="group relative !py-0 overflow-hidden transition-all duration-200 hover:-translate-y-px hover:ring-1 hover:ring-primary/25">
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-[3px]"
        style={{ background: meta.color }}
      />
      <div className="p-4 pl-5">
        <div className="mb-2 flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium"
            style={{
              color: meta.color,
              background: `${meta.color}14`,
              boxShadow: `inset 0 0 0 1px ${meta.color}33`,
            }}
          >
            <Icon className="h-3 w-3" /> {meta.label}
          </span>
          <span className="truncate text-[13px] font-semibold">
            {mention.clientAccount.businessName}
          </span>
          <span className="whitespace-nowrap text-[12px] text-muted-foreground">
            · {formatDistanceToNow(new Date(mention.foundAt), { addSuffix: true })}
          </span>
          {mention.service && (
            <span className="ml-auto shrink-0 rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary ring-1 ring-inset ring-primary/25">
              {mention.service}
            </span>
          )}
        </div>

        <p className="line-clamp-3 text-[13.5px] leading-relaxed text-foreground/90">
          {mention.snippet}
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
          {mention.city && (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5" /> {mention.city}
            </span>
          )}
          {mention.whatsappSentAt ? (
            <span
              title={`Sent to WhatsApp ${new Date(mention.whatsappSentAt).toLocaleString()}`}
              className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-600 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-500"
            >
              <MessageCircle className="h-3 w-3" /> Sent to WhatsApp
            </span>
          ) : (
            mention.status === 'NEW' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-inset ring-border/60">
                <MessageCircle className="h-3 w-3" /> Not sent
              </span>
            )
          )}
        </div>

        <div className="mt-3 flex items-center gap-1 border-t border-border/40 pt-3">
          <Button
            asChild
            size="sm"
            variant="ghost"
            className="h-8 gap-1.5 text-xs text-foreground/80"
          >
            <a href={mention.threadUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="h-3.5 w-3.5" /> Open thread
            </a>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            className="h-8 gap-1.5 text-xs text-primary hover:bg-primary/10"
            onClick={() =>
              act(async () => {
                const r = await createTaskFromMention(mention.id)
                if (r.ok) toast.success('Task created in Client Requests')
                return r
              })
            }
          >
            <ListPlus className="h-3.5 w-3.5" /> Create task
          </Button>

          <div className="ml-auto flex items-center gap-1">
            {mention.status !== 'ENGAGED' && (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                className="h-8 gap-1.5 text-xs text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-500"
                onClick={() => act(() => setMentionStatus(mention.id, 'ENGAGED'))}
              >
                <Check className="h-3.5 w-3.5" /> Engaged
              </Button>
            )}
            {mention.status !== 'DISMISSED' && (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                className="h-8 gap-1.5 text-xs text-muted-foreground"
                onClick={() => act(() => setMentionStatus(mention.id, 'DISMISSED'))}
              >
                <X className="h-3.5 w-3.5" /> Dismiss
              </Button>
            )}
          </div>
        </div>
      </div>
    </Card>
  )
}
