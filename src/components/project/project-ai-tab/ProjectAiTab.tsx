'use client'

import { useIsHidden } from '@/components/shared/modules-context'
import { useState } from 'react'
import Link from 'next/link'
import { Sparkles, ChevronDown, Settings2 } from 'lucide-react'
import type {
  AiTabData,
  AiUsageStats,
} from '@/components/project/project-page-tabs'
import { SendUpdateCard } from './SendUpdateCard'
import { UsageCard } from './UsageCard'
import { AgentsGrid } from './AgentsGrid'
import { RecentUpdatesPanel } from './RecentUpdatesPanel'

interface Props {
  projectId: string
  data: AiTabData | null
  usage: AiUsageStats | null
  currentUserRole: string | null
}

export function ProjectAiTab({
  projectId,
  data,
  usage,
  currentUserRole,
}: Props) {
  const [showAdmin, setShowAdmin] = useState(false)
  const agentsHidden = useIsHidden()('/agents')

  if (!data) {
    return (
      <div className="p-6 sm:p-8">
        <div className="rounded-2xl border border-border/60 bg-card/40 p-8 text-center">
          <p className="text-sm text-muted-foreground">
            No AI client is linked to this project.{' '}
            {currentUserRole === 'ADMIN' && !agentsHidden && (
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

  // The Ask AI hero used to live here, but the assistant is now reachable
  // from any project page via the floating ✨ button. Custom per-client
  // agents AND custom global agents both appear in the grid so members can
  // pick a specialist. Built-ins are excluded because they're triggered via
  // dedicated actions (Send Client Update via SendUpdateCard; the per-client
  // Client Assistant via the floating ✨ button).
  const chattableOthers = data.agents.filter((a) => !a.isBuiltIn)

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-[1280px]">
      {/* Slim header */}
      <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5 text-primary" />
        <span>
          AI Workspace · linked to{' '}
          <span className="text-foreground font-medium">{data.client.name}</span>
        </span>
        <span className="text-muted-foreground">·</span>
        <span className="text-muted-foreground">
          Tap the ✨ button on the right edge to chat with the assistant from any tab.
        </span>
      </div>

      {/* Primary action — Send Client Update is the headline tool on this
          tab now that the chat lives in the floating panel. */}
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

      {/* Other chattable agents — only shown when at least one custom agent
          exists for this client. Global display-only agents are hidden. */}
      {chattableOthers.length > 0 && (
        <AgentsGrid agents={chattableOthers} projectId={projectId} />
      )}

      {/* Recent client updates sent from this project. Conversations now
          live inside the floating chat panel's sidebar — no second listing
          needed here. */}
      <RecentUpdatesPanel updates={data.recentUpdates} />

      {/* Admin-only collapsed section: usage + configure links + skills management */}
      {isAdmin && (
        <div className="pt-2">
          <button
            type="button"
            onClick={() => setShowAdmin((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Admin tools
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${showAdmin ? 'rotate-180' : ''}`}
            />
          </button>

          {showAdmin && (
            <div className="mt-3 space-y-4 rounded-xl border border-border/60 bg-card/30 p-4">
              {usage && (
                <UsageCard
                  tokens={usage.tokens}
                  costCents={usage.costCents}
                  monthStart={usage.monthStart}
                />
              )}
              <div className="flex flex-wrap gap-2 text-xs">
                <Link
                  href={`/agents/clients/${data.client.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 px-3 py-1.5 hover:bg-muted/50 transition-colors"
                >
                  Configure agents & knowledge →
                </Link>
                <Link
                  href={`/agents/clients/${data.client.id}/settings`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 px-3 py-1.5 hover:bg-muted/50 transition-colors"
                >
                  Client settings →
                </Link>
                <Link
                  href="/agents/skills"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 px-3 py-1.5 hover:bg-muted/50 transition-colors"
                >
                  Manage skills →
                </Link>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
