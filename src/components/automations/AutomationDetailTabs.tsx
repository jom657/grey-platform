'use client'

import { useState } from 'react'
import { Inbox, Users, Settings2, History, BookOpen, ClipboardCheck, type LucideIcon } from 'lucide-react'
import { MentionInbox } from './MentionInbox'
import { AutomationClientsPanel } from './AutomationClientsPanel'
import { AutomationSettingsPanel } from './AutomationSettingsPanel'
import { AutomationRunsPanel } from './AutomationRunsPanel'
import { AutomationHowItWorks } from './AutomationHowItWorks'
import { HighlightsReviewPanel } from './HighlightsReviewPanel'
import { HIGHLIGHTS_KEY } from '@/lib/highlights/constants'

type Automation = {
  id: string
  key: string
  name: string
  enabled: boolean
  cronExpr: string
  digestChannel: string | null
  input: unknown
  contextProfile: unknown
  skill: {
    displayName: string | null
    name: string
    promptTemplate: string | null
    claudeCodeSkillName: string | null
  } | null
}

type Stats = { newMentions: number; enrolledClients: number } | null

type TabKey = 'HowItWorks' | 'Review' | 'Results' | 'Clients' | 'Settings'

export function AutomationDetailTabs({
  automation,
  stats,
  initialTab,
}: {
  automation: Automation
  stats: Stats
  /** `?tab=settings` opens Settings (Tools → Content links its writing rules here). */
  initialTab?: 'settings'
}) {
  const isHighlights = automation.key === HIGHLIGHTS_KEY
  const [tab, setTab] = useState<TabKey>(initialTab === 'settings' ? 'Settings' : isHighlights ? 'Review' : 'Results')

  // The first tab is the Forum Mentions lead-inbox only for that automation;
  // every other automation reports into the client's board, so it shows a
  // generic run-history list instead.
  const isMentions = automation.key === 'forum-mentions'
  const tabs: { key: TabKey; label: string; icon: LucideIcon }[] = [
    { key: 'HowItWorks', label: 'How it works', icon: BookOpen },
    ...(isHighlights ? [{ key: 'Review' as TabKey, label: 'Review', icon: ClipboardCheck }] : []),
    isMentions
      ? { key: 'Results', label: 'Results', icon: Inbox }
      : { key: 'Results', label: 'Runs', icon: History },
    { key: 'Clients', label: 'Clients', icon: Users },
    { key: 'Settings', label: 'Settings', icon: Settings2 },
  ]

  const badgeFor = (key: string) =>
    key === 'Results'
      ? isMentions
        ? stats?.newMentions
        : undefined
      : key === 'Clients'
        ? stats?.enrolledClients
        : undefined

  return (
    <div className="space-y-5">
      <div className="flex gap-1 border-b border-border/60">
        {tabs.map((t) => {
          const active = tab === t.key
          const Icon = t.icon
          const badge = badgeFor(t.key)
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`group relative inline-flex items-center gap-2 px-3.5 py-2.5 text-sm transition-colors ${
                active ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon
                className={`h-4 w-4 ${active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'}`}
              />
              {t.label}
              {badge != null && badge > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums ring-1 ring-inset ${
                    active
                      ? 'bg-primary/15 text-primary ring-primary/25'
                      : 'bg-muted/60 text-muted-foreground ring-border/60'
                  }`}
                >
                  {badge}
                </span>
              )}
              {active && (
                <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-primary shadow-[0_0_8px_0] shadow-primary/50" />
              )}
            </button>
          )
        })}
      </div>

      {tab === 'HowItWorks' && (
        <AutomationHowItWorks
          automation={{
            key: automation.key,
            name: automation.name,
            cronExpr: automation.cronExpr,
            digestChannel: automation.digestChannel,
            enabled: automation.enabled,
          }}
        />
      )}
      {tab === 'Review' && isHighlights && <HighlightsReviewPanel />}
      {tab === 'Results' &&
        (isMentions ? (
          <MentionInbox automationId={automation.id} />
        ) : (
          <AutomationRunsPanel automationId={automation.id} />
        ))}
      {tab === 'Clients' && (
        <AutomationClientsPanel
          automationId={automation.id}
          automationKey={automation.key}
          perClientChannel={isMentions ? 'whatsapp' : automation.digestChannel ? 'discord' : null}
          digestChannel={automation.digestChannel}
        />
      )}
      {tab === 'Settings' && <AutomationSettingsPanel automation={automation} />}
    </div>
  )
}
