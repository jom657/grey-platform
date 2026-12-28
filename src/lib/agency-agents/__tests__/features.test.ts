import { ACTION_KINDS, type ActionKind } from '../actions/kinds'
import { AGENTS_FEATURE, actionFeatureBlock, agentAccessBlock } from '../features'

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

describe('actionFeatureBlock', () => {
  const TOOL: Partial<Record<ActionKind, [feature: string, text: string]>> = {
    gbp_post: ['tool:gbp', 'Business Profile is off for this agency.'],
    gbp_review_reply: ['tool:gbp', 'Business Profile is off for this agency.'],
    gbp_profile_update: ['tool:gbp', 'Business Profile is off for this agency.'],
    social_post: ['tool:content', 'Content is off for this agency.'],
    seo_fix: ['tool:seo-fixes', 'SEO Fixes is off for this agency.'],
  }
  const own = ACTION_KINDS.filter((k) => !TOOL[k])

  it.each(Object.entries(TOOL) as [ActionKind, [string, string]][])('%s needs its tool for both levels, house included', (kind, [feature, text]) => {
    for (const access of ['AGENCY', 'TEAM'] as const) {
      expect(actionFeatureBlock(on, kind, access)).toBe(text)
      expect(actionFeatureBlock(house, kind, access)).toBe(text)
      expect(actionFeatureBlock({ kind: 'WHITE_LABEL', features: [feature] }, kind, access)).toBeNull()
    }
  })

  it('the other kinds follow the AI agents switch, which our team and the house agency skip', () => {
    expect(own).toEqual(['wp_draft', 'wp_update_draft', 'drive_save', 'google_doc'])
    for (const kind of own) {
      expect(actionFeatureBlock(off, kind, 'AGENCY')).toBe(OFF)
      expect(actionFeatureBlock(on, kind, 'AGENCY')).toBeNull()
      expect(actionFeatureBlock(house, kind, 'AGENCY')).toBeNull()
      expect(actionFeatureBlock(off, kind, 'TEAM')).toBeNull()
    }
  })
})
