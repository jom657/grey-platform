import { buildAgentContext, missingForAgent, renderClientFacts, AGENT_BRAIN_SECTIONS, type ClientFacts } from '../brain-profile'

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

  it('invalid brain falls back to facts', () => {
    const out = buildAgentContext({ agentKey: 'seo', facts, brain: 'nope', playbook: { rules: 'R' } })
    expect(out).toContain('## Client facts')
    expect(out).toContain('## Agency playbook')
    expect(out).not.toContain('Target keywords')
  })
})
