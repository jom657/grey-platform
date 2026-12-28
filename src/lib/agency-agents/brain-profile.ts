import { BRAIN_LISTS, BRAIN_SECTIONS, clientBrainSchema, renderBrainSections, type ClientBrain } from '@/lib/clients/brain'
import { renderPlaybook, type AgencyPlaybook } from '@/lib/agencies/playbook-render'

/** The agent everyone uses. */
export const ASSISTANT_KEY = 'assistant'

/** The other keys stay because old chats and work carry them. */
export const AGENT_KEYS = ['sonic', 'seo', 'content', 'ads', ASSISTANT_KEY] as const
export type AgentKey = (typeof AGENT_KEYS)[number]

export const AGENT_LABELS: Record<AgentKey, string> = {
  sonic: 'Sonic',
  seo: 'SEO',
  content: 'Content',
  ads: 'Ads',
  assistant: 'AI agent',
}

/** Which Brain sections and lists each agent receives (never credentials). */
export const AGENT_BRAIN_SECTIONS: Record<AgentKey, readonly string[]> = {
  sonic: ['businessSnapshot', 'services', 'serviceAreas', 'brandLook', 'voiceTone', 'differentiators', 'priorityPages', 'dosDonts'],
  seo: ['businessSnapshot', 'services', 'serviceAreas', 'targetKeywords', 'priorityPages', 'competitorList', 'dosDonts'],
  content: ['businessSnapshot', 'services', 'serviceAreas', 'voiceTone', 'writingSamples', 'audience', 'offers', 'differentiators', 'targetKeywords', 'priorityPages', 'dosDonts'],
  ads: ['businessSnapshot', 'services', 'voiceTone', 'writingSamples', 'priorityPages', 'serviceAreas', 'offers', 'conversionGoals', 'audience', 'competitorList', 'dosDonts'],
  assistant: ['businessSnapshot', 'services', 'serviceAreas', 'voiceTone', 'writingSamples', 'audience', 'offers', 'differentiators', 'targetKeywords', 'priorityPages', 'competitorList', 'conversionGoals', 'dosDonts'],
}

export type ClientFacts = {
  businessName: string
  website: string | null
  phone: string | null
  address: string | null
  serviceArea: string | null
}

/** Facts from the client record; they win over anything written in the Brain. */
export function renderClientFacts(f: ClientFacts): string {
  const rows: [string, string | null][] = [
    ['Business', f.businessName],
    ['Website', f.website],
    ['Phone', f.phone],
    ['Address', f.address],
    ['Service area', f.serviceArea],
  ]
  const lines = rows.flatMap(([label, v]) => (v && v.trim() ? [`${label}: ${v.trim()}`] : []))
  return ['## Client facts', ...lines].join('\n')
}

export function buildAgentContext(input: {
  agentKey: AgentKey
  facts: ClientFacts
  brain: unknown
  playbook: AgencyPlaybook | null
}): string {
  const parts = [renderClientFacts(input.facts)]
  const playbook = renderPlaybook(input.playbook)
  if (playbook) parts.push(`## Agency playbook\n\n${playbook}`)
  const parsed = clientBrainSchema.safeParse(input.brain)
  if (parsed.success) {
    const sections = renderBrainSections(parsed.data as ClientBrain, [...AGENT_BRAIN_SECTIONS[input.agentKey]])
    if (sections) parts.push(sections)
  }
  return parts.join('\n\n')
}

export function missingForAgent(brain: unknown, agentKey: AgentKey): { key: string; label: string }[] {
  const parsed = clientBrainSchema.safeParse(brain)
  const b = parsed.success ? (parsed.data as ClientBrain) : null
  const out: { key: string; label: string }[] = []
  for (const key of AGENT_BRAIN_SECTIONS[agentKey]) {
    const section = BRAIN_SECTIONS.find((s) => s.key === key)
    if (section) {
      const bucket = b?.[section.group] as Record<string, string | undefined> | undefined
      if (!(bucket?.[key] ?? '').trim()) out.push({ key, label: section.label })
      continue
    }
    const list = BRAIN_LISTS.find((l) => l.key === key)
    if (list) {
      const arr = (b as unknown as Record<string, unknown[] | undefined> | null)?.[key]
      if (!arr || arr.length === 0) out.push({ key, label: list.label })
    }
  }
  return out
}
