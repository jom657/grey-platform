'use client'

import Link from 'next/link'
import { Sparkles } from 'lucide-react'
import type {
  AiTabData,
  AiUsageStats,
  AiConversations,
} from '@/components/project/project-page-tabs'
import { SendUpdateCard } from './SendUpdateCard'
import { UsageCard } from './UsageCard'
import { AgentsGrid } from './AgentsGrid'
import { SkillsPanel } from './SkillsPanel'
import { RecentUpdatesPanel } from './RecentUpdatesPanel'
import { RecentConversationsPanel } from './RecentConversationsPanel'

interface Props {
  projectId: string
  data: AiTabData | null
  usage: AiUsageStats | null
  conversations: AiConversations
  currentUserRole: string | null
}

export function ProjectAiTab({ projectId, data, usage, conversations, currentUserRole }: Props) {
  if (!data) {
    return (
      <div className="p-6 sm:p-8">
        <div className="rounded-2xl border border-border/60 bg-card/40 p-8 text-center">
          <p className="text-sm text-muted-foreground">
            No AI client is linked to this project.{' '}
            {currentUserRole === 'ADMIN' && (
              <Link href="/agents" className="text-primary hover:underline">
                Link one in the AI Agents tab →
              </Link>
            )}
          </p>
        </div>
      </div>
    )
  }

  const isAdmin = currentUserRole === 'ADMIN' || currentUserRole === 'MANAGER'

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-start gap-4 flex-wrap min-w-0">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
          <Sparkles className="h-[19px] w-[19px]" strokeWidth={2} />
        </div>
        <div className="min-w-0 space-y-1">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
            <Sparkles className="h-3 w-3 text-primary" />
            <span>AI Workspace</span>
          </p>
          <h2 className="text-lg font-semibold tracking-tight">Linked to {data.client.name}</h2>
          <p className="text-xs text-muted-foreground">
            Members can chat, run skills, and send client updates here.{' '}
            {isAdmin && (
              <>
                Configure agents and knowledge in{' '}
                <Link
                  href={`/agents/clients/${data.client.id}`}
                  className="text-primary hover:underline"
                >
                  AI Agents →
                </Link>
              </>
            )}
          </p>
        </div>
      </div>

      <SendUpdateCard
        projectId={projectId}
        canSend={data.canSendUpdate}
        clientId={data.client.id}
        clientName={data.client.name}
        contactEmail={data.client.contactEmail}
        ccEmails={data.client.ccEmails}
        lastUpdate={data.lastUpdate}
        isAdmin={isAdmin}
      />

      {usage && <UsageCard tokens={usage.tokens} costCents={usage.costCents} monthStart={usage.monthStart} />}

      <AgentsGrid agents={data.agents} clientId={data.client.id} projectId={projectId} isAdmin={isAdmin} />

      <SkillsPanel skills={data.skills} clientId={data.client.id} />

      <RecentUpdatesPanel updates={data.recentUpdates} />

      <RecentConversationsPanel conversations={conversations} clientId={data.client.id} />
    </div>
  )
}
