import { enabledAgents } from '../enabled'
import { AGENTS_FEATURE, AGENT_FEATURE_KEYS, agentFeatureKey } from '../features'

describe('enabledAgents', () => {
  it('the house agency gets the three runnable agents, in order, without stored keys', () => {
    expect(enabledAgents({ kind: 'HOUSE', features: [] })).toEqual(['seo', 'content', 'ads'])
  })

  it('an agency with only tool:agents gets none', () => {
    expect(enabledAgents({ kind: 'WHITE_LABEL', features: [AGENTS_FEATURE] })).toEqual([])
  })

  it('an agency without tool:agents gets none, even with agent keys', () => {
    expect(enabledAgents({ kind: 'WHITE_LABEL', features: [agentFeatureKey('seo')] })).toEqual([])
  })

  it('tool:agents plus agent:content gives content only', () => {
    expect(enabledAgents({ kind: 'WHITE_LABEL', features: [AGENTS_FEATURE, agentFeatureKey('content')] })).toEqual(['content'])
  })

  it('keeps the SEO, Content, Ads order whatever the stored order', () => {
    const features = [agentFeatureKey('ads'), AGENTS_FEATURE, agentFeatureKey('seo')]
    expect(enabledAgents({ kind: 'WHITE_LABEL', features })).toEqual(['seo', 'ads'])
  })

  it('never includes Sonic', () => {
    expect(enabledAgents({ kind: 'HOUSE', features: [] })).not.toContain('sonic')
    const all = { kind: 'WHITE_LABEL', features: [AGENTS_FEATURE, ...AGENT_FEATURE_KEYS] }
    expect(enabledAgents(all)).toEqual(['seo', 'content', 'ads'])
  })
})
