import { AGENT_KEYS, AGENT_LABELS, ASSISTANT_KEY, buildAgentContext, missingForAgent, renderClientFacts, AGENT_BRAIN_SECTIONS, type ClientFacts } from '../brain-profile'
import { BRAIN_LISTS, BRAIN_SECTIONS } from '@/lib/clients/brain'

const facts: ClientFacts = {
  businessName: 'Acme Plumbing',
  website: 'https://acme.test',
  phone: '555-0100',
  address: null,
  serviceArea: 'Austin',
}

const brain = {
  version: 2,
  core: { businessSnapshot: 'We fix pipes. Call 555-9999.', voiceTone: 'Friendly and plain.' },
  extended: {},
  marketing: {},
  targetKeywords: [{ keyword: 'plumber austin' }],
  credentials: 'SECRET-LOGIN-123',
}

describe('brain-profile', () => {
  it('seo context includes keywords and not voice', () => {
    const out = buildAgentContext({ agentKey: 'seo', facts, brain, playbook: null })
    expect(out).toContain('## Target keywords')
    expect(out).not.toContain('## Voice & tone')
  })

  it('facts come from the record', () => {
    const out = buildAgentContext({ agentKey: 'sonic', facts, brain, playbook: null })
    expect(out).toContain('## Client facts')
    expect(out).toContain('Phone: 555-0100')
    expect(out).toContain('Business: Acme Plumbing')
    expect(out).not.toContain('Address:')
    expect(renderClientFacts(facts)).toContain('Service area: Austin')
  })

  it('includes the playbook when present', () => {
    const out = buildAgentContext({ agentKey: 'seo', facts, brain, playbook: { rules: 'Be kind' } })
    expect(out).toContain('## Agency playbook')
    expect(out).toContain('Be kind')
    expect(buildAgentContext({ agentKey: 'seo', facts, brain, playbook: {} })).not.toContain('## Agency playbook')
  })

  it('never includes credentials', () => {
    for (const k of Object.keys(AGENT_BRAIN_SECTIONS) as (keyof typeof AGENT_BRAIN_SECTIONS)[]) {
      expect(buildAgentContext({ agentKey: k, facts, brain, playbook: null })).not.toContain('SECRET-LOGIN-123')
    }
  })

  it('missingForAgent lists empty profile keys in order', () => {
    const labels = missingForAgent({ version: 2, core: {}, extended: {}, marketing: {} }, 'ads').map((m) => m.label)
    expect(labels.slice(0, 3)).toEqual(['Business snapshot', 'Services & offers', 'Voice & tone'])
    expect(AGENT_BRAIN_SECTIONS.ads).toEqual(expect.arrayContaining(['voiceTone', 'priorityPages']))
    expect(missingForAgent(brain, 'seo').map((m) => m.key)).toEqual(['services', 'serviceAreas', 'priorityPages', 'competitorList', 'dosDonts'])
  })

  it('pins the content list (the sidecar content/AGENT.md and its test copy must match)', () => {
    expect(AGENT_BRAIN_SECTIONS.content).toEqual([
      'businessSnapshot', 'services', 'serviceAreas', 'voiceTone', 'writingSamples', 'audience', 'offers', 'differentiators', 'targetKeywords', 'priorityPages', 'dosDonts',
    ])
    const content = buildAgentContext({ agentKey: 'content', facts, brain, playbook: null })
    expect(content).not.toContain('SECRET-LOGIN-123')
  })

  it('the one agent is the assistant; the old keys stay for old chats and work', () => {
    expect(ASSISTANT_KEY).toBe('assistant')
    expect(AGENT_KEYS).toEqual(['sonic', 'seo', 'content', 'ads', 'assistant'])
    expect(AGENT_LABELS.assistant).toBe('AI agent')
  })

  it('pins the assistant list (the sidecar assistant/AGENT.md must match)', () => {
    expect(AGENT_BRAIN_SECTIONS.assistant).toEqual([
      'businessSnapshot', 'services', 'serviceAreas', 'voiceTone', 'writingSamples', 'audience', 'offers', 'differentiators', 'targetKeywords', 'priorityPages', 'competitorList', 'conversionGoals', 'dosDonts',
    ])
  })

  it('every listed key is a real Brain section or list', () => {
    const known = new Set<string>([...BRAIN_SECTIONS.map((s) => s.key), ...BRAIN_LISTS.map((l) => l.key)])
    for (const [agent, keys] of Object.entries(AGENT_BRAIN_SECTIONS)) {
      expect({ agent, unknown: keys.filter((k) => !known.has(k)) }).toEqual({ agent, unknown: [] })
    }
  })

  it('invalid brain falls back to facts', () => {
    const out = buildAgentContext({ agentKey: 'seo', facts, brain: 'nope', playbook: { rules: 'R' } })
    expect(out).toContain('## Client facts')
    expect(out).toContain('## Agency playbook')
    expect(out).not.toContain('Target keywords')
  })
})
