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
      <Card className="!py-0 overflow-hidden">
        <div className="px-4 py-2.5 flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-muted/60 text-muted-foreground shrink-0">
            <Send className="h-3.5 w-3.5" />
          </div>
          <p className="text-[12.5px] text-muted-foreground min-w-0 flex-1 truncate">
            Send Client Update disabled — add a contact email for {clientName}.
          </p>
          {isAdmin && (
            <Link
              href={`/agents/clients/${clientId}/settings`}
              className="text-[12px] text-primary hover:underline shrink-0"
            >
              Open settings →
            </Link>
          )}
        </div>
      </Card>
    )
  }

  const lastSentLabel = lastUpdate?.sentAt
    ? `Last sent ${formatDistanceToNow(lastUpdate.sentAt, { addSuffix: true })}`
    : 'No updates sent yet'

  return (
    <>
      <Card className="!py-0 overflow-hidden relative">
        <div
          className="pointer-events-none absolute -top-10 -right-10 h-24 w-24 rounded-full blur-3xl opacity-50 bg-primary/15"
          aria-hidden
        />
        <div className="px-4 py-2.5 flex items-center gap-3 relative">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shrink-0">
            <Send className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1 flex items-center gap-2 flex-wrap">
            <p className="text-[13px] font-semibold tracking-tight">
              Send Client Update
            </p>
            <span className="text-muted-foreground/60 text-xs hidden sm:inline">·</span>
            <p className="text-[12px] text-muted-foreground truncate">
              <span className="text-foreground/80">{contactEmail}</span>
              <span className="mx-1.5 text-muted-foreground/50">·</span>
              <span className="tabular-nums">{lastSentLabel}</span>
            </p>
          </div>
          <Button
            onClick={() => setOpen(true)}
            size="sm"
            className="gap-1.5 shrink-0 h-8 px-3 text-[12.5px]"
          >
            Compose
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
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
