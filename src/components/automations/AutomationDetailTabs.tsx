'use client'

import { useState } from 'react'
import { MentionInbox } from './MentionInbox'
import { AutomationClientsPanel } from './AutomationClientsPanel'
import { AutomationSettingsPanel } from './AutomationSettingsPanel'

type Automation = {
  id: string
  cronExpr: string
  digestChannel: string | null
  input: unknown
  skill: {
    displayName: string | null
    name: string
    promptTemplate: string | null
    claudeCodeSkillName: string | null
  } | null
}

const TABS = ['Results', 'Clients', 'Settings'] as const

export function AutomationDetailTabs({ automation }: { automation: Automation }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Results')
  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b border-border/60">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`text-sm px-3 py-2 ${
              tab === t ? 'font-medium border-b-2 border-foreground' : 'text-muted-foreground'
            }`}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === 'Results' && <MentionInbox automationId={automation.id} />}
      {tab === 'Clients' && <AutomationClientsPanel automationId={automation.id} />}
      {tab === 'Settings' && <AutomationSettingsPanel automation={automation} />}
    </div>
  )
}
