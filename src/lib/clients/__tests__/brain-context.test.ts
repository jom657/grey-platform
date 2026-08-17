const findUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { clientAccount: { findUnique: (...a: unknown[]) => findUnique(...a) } },
}))

import { buildClientContextFromBrain, buildClientContext, resolveSections } from '../brain-context'

const brain = {
  version: 1,
  core: { businessSnapshot: 'Plumber', voiceTone: 'Warm' },
  extended: { competitors: 'X' },
}

beforeEach(() => jest.clearAllMocks())

describe('resolveSections', () => {
  it('defaults to core keys', () => {
    expect(resolveSections()).toEqual([
      'businessSnapshot',
      'voiceTone',
      'services',
      'audience',
      'dosDonts',
    ])
  })
  it('uses profile.sections when non-empty', () => {
    expect(resolveSections({ sections: ['competitors'] })).toEqual(['competitors'])
  })
})

describe('buildClientContextFromBrain', () => {
  it('renders core sections by default, not extended', () => {
    const md = buildClientContextFromBrain(brain)
    expect(md).toContain('## Business snapshot')
    expect(md).toContain('## Voice & tone')
    expect(md).not.toContain('## Competitors')
  })
  it('honours a profile selecting an extended section', () => {
    expect(buildClientContextFromBrain(brain, { sections: ['competitors'] })).toContain(
      '## Competitors'
    )
  })
  it('returns empty for null/invalid brain', () => {
    expect(buildClientContextFromBrain(null)).toBe('')
    expect(buildClientContextFromBrain({ nope: true })).toBe('')
  })
})

describe('buildClientContext', () => {
  it('renders selected brain sections when brain has content', async () => {
    findUnique.mockResolvedValue({ brain, aiContext: 'legacy blob' })
    expect(await buildClientContext('c1')).toContain('## Business snapshot')
  })
  it('falls back to legacy aiContext when brain is empty', async () => {
    findUnique.mockResolvedValue({ brain: null, aiContext: 'legacy blob' })
    expect(await buildClientContext('c1')).toBe('legacy blob')
  })
  it('returns empty when neither exists', async () => {
    findUnique.mockResolvedValue({ brain: null, aiContext: null })
    expect(await buildClientContext('c1')).toBe('')
  })
})
