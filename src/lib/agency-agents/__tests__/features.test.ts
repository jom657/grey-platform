import { AGENTS_FEATURE, AGENT_FEATURE_KEYS, agentAccessBlock, agentFeatureKey } from '../features'
import { AGENT_KEYS } from '../brain-profile'

const house = { kind: 'HOUSE', features: [] as string[] }

describe('agent feature keys', () => {
  it('names the four agent keys', () => {
    expect(AGENT_FEATURE_KEYS).toEqual(['agent:sonic', 'agent:seo', 'agent:content', 'agent:ads'])
    expect(agentFeatureKey('seo')).toBe('agent:seo')
  })

  it('house agency passes every agent key', () => {
    for (const k of AGENT_KEYS) expect(agentAccessBlock(house, k)).toBeNull()
  })

  it('regular agency needs tool:agents and the agent key', () => {
    const none = { kind: 'WHITE_LABEL', features: [] }
    expect(agentAccessBlock(none, 'seo')).toBe('AI agents are off for this agency.')
    const onlyTool = { kind: 'WHITE_LABEL', features: [AGENTS_FEATURE] }
    expect(agentAccessBlock(onlyTool, 'seo')).toBe('This agent is off for this agency.')
    const onlyKey = { kind: 'WHITE_LABEL', features: ['agent:seo'] }
    expect(agentAccessBlock(onlyKey, 'seo')).toBe('AI agents are off for this agency.')
    const both = { kind: 'WHITE_LABEL', features: [AGENTS_FEATURE, 'agent:seo'] }
    expect(agentAccessBlock(both, 'seo')).toBeNull()
    expect(agentAccessBlock(both, 'ads')).toBe('This agent is off for this agency.')
  })
})
