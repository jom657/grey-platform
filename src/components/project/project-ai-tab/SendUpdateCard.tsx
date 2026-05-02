'use client'

import { useState } from 'react'
import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { Send, ArrowRight } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { SendUpdateModal } from '@/components/project/send-update-modal/SendUpdateModal'

interface Props {
  projectId: string
  canSend: boolean
  clientId: string
  clientName: string
  contactEmail: string | null
  ccEmails: string[]
  lastUpdate: { sentAt: Date | null; taskCount: number } | null
  isAdmin: boolean
}

export function SendUpdateCard({
  projectId,
  canSend,
  clientId,
  clientName,
  contactEmail,
  ccEmails,
  lastUpdate,
  isAdmin,
}: Props) {
  const [open, setOpen] = useState(false)

  if (!canSend) {
    return (
      <Card className="!py-0 overflow-hidden h-full">
        <div className="p-5 flex items-start gap-4 h-full">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted/60 text-muted-foreground shrink-0">
            <Send className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-sm">Send Client Update — disabled</p>
            <p className="text-[13px] text-muted-foreground mt-1">
              Add a contact email for {clientName} to enable sending updates.{' '}
              {isAdmin && (
                <Link
                  href={`/agents/clients/${clientId}/settings`}
                  className="text-primary hover:underline"
                >
                  Open client settings →
                </Link>
              )}
            </p>
          </div>
        </div>
      </Card>
    )
  }

  const lastSentLabel = lastUpdate?.sentAt
    ? `Last sent ${formatDistanceToNow(lastUpdate.sentAt, { addSuffix: true })} (${lastUpdate.taskCount} task${lastUpdate.taskCount !== 1 ? 's' : ''})`
    : 'No updates sent yet'

  return (
    <>
      <Card className="!py-0 overflow-hidden relative h-full">
        <div
          className="pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-50 bg-primary/15"
          aria-hidden
        />
        <div className="p-5 sm:p-6 flex flex-col gap-4 relative h-full">
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shrink-0">
              <Send className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
                Composer
              </p>
              <p className="font-semibold text-base sm:text-[17px] tracking-tight">
                Send Client Update
              </p>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Auto-summarize project progress for {clientName} and review before sending to{' '}
                <span className="text-foreground font-medium">{contactEmail}</span>.
              </p>
            </div>
          </div>

          <div className="flex items-end justify-between gap-3 mt-auto">
            <p className="text-[12px] text-muted-foreground/80 tabular-nums">
              {lastSentLabel}
            </p>
            <Button onClick={() => setOpen(true)} className="gap-1.5 shrink-0">
              Compose update
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </Card>

      <SendUpdateModal
        open={open}
        onOpenChange={setOpen}
        projectId={projectId}
        clientName={clientName}
        contactEmail={contactEmail!}
        defaultCcEmails={ccEmails}
      />
    </>
  )
}
