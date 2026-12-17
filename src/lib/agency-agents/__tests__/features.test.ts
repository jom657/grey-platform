import { AGENTS_FEATURE, agentAccessBlock } from '../features'

const OFF = 'AI agents are off for this agency.'
const house = { kind: 'HOUSE', features: [] as string[] }
const off = { kind: 'WHITE_LABEL', features: [] as string[] }
const on = { kind: 'WHITE_LABEL', features: [AGENTS_FEATURE] }

describe('agentAccessBlock', () => {
  it('our team can always use the agent, also when the agency has it off', () => {
    for (const agency of [house, off, on]) expect(agentAccessBlock(agency, 'TEAM')).toBeNull()
  })

  it('an agency needs tool:agents and nothing else', () => {
    expect(agentAccessBlock(off, 'AGENCY')).toBe(OFF)
    expect(agentAccessBlock(on, 'AGENCY')).toBeNull()
  })

  it('the house agency passes without the feature', () => {
    expect(agentAccessBlock(house, 'AGENCY')).toBeNull()
  })

  it('a stored key of an old agent gives nothing', () => {
    expect(agentAccessBlock({ kind: 'WHITE_LABEL', features: ['agent:seo'] }, 'AGENCY')).toBe(OFF)
  })
})
