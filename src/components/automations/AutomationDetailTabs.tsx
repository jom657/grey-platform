'use client'

import { useState } from 'react'
import { Inbox, Users, Settings2, type LucideIcon } from 'lucide-react'
import { MentionInbox } from './MentionInbox'
import { AutomationClientsPanel } from './AutomationClientsPanel'
import { AutomationSettingsPanel } from './AutomationSettingsPanel'

type Automation = {
  id: string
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

const TABS: { key: 'Results' | 'Clients' | 'Settings'; label: string; icon: LucideIcon }[] = [
  { key: 'Results', label: 'Results', icon: Inbox },
  { key: 'Clients', label: 'Clients', icon: Users },
  { key: 'Settings', label: 'Settings', icon: Settings2 },
]

export function AutomationDetailTabs({
  automation,
  stats,
}: {
  automation: Automation
  stats: Stats
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('Results')

  const badgeFor = (key: string) =>
    key === 'Results' ? stats?.newMentions : key === 'Clients' ? stats?.enrolledClients : undefined

  return (
    <div className="space-y-5">
      <div className="flex gap-1 border-b border-border/60">
        {TABS.map((t) => {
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

      {tab === 'Results' && <MentionInbox automationId={automation.id} />}
      {tab === 'Clients' && <AutomationClientsPanel automationId={automation.id} />}
      {tab === 'Settings' && <AutomationSettingsPanel automation={automation} />}
    </div>
  )
}
