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
  it('defaults to all 9 section keys (whole Brain)', () => {
    expect(resolveSections()).toEqual([
      'businessSnapshot',
      'voiceTone',
      'services',
      'audience',
      'dosDonts',
      'differentiators',
      'competitors',
      'reportingPrefs',
      'keyLinks',
    ])
  })
  it('uses profile.sections when non-empty (narrowing)', () => {
    expect(resolveSections({ sections: ['competitors'] })).toEqual(['competitors'])
  })
})

describe('buildClientContextFromBrain', () => {
  it('renders the whole Brain (core + extended) by default', () => {
    const md = buildClientContextFromBrain(brain)
    expect(md).toContain('## Business snapshot')
    expect(md).toContain('## Voice & tone')
    expect(md).toContain('## Competitors')
  })
  it('narrows to a profile subset', () => {
    const md = buildClientContextFromBrain(brain, { sections: ['competitors'] })
    expect(md).toContain('## Competitors')
    expect(md).not.toContain('## Business snapshot')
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
