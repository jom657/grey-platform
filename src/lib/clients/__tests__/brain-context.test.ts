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
  credentials: 'SSH root@host pw hunter2',
  legacy: 'undistributed raw notes',
}

beforeEach(() => jest.clearAllMocks())

describe('resolveSections', () => {
  it('defaults to all 13 section keys and 4 list keys (whole Brain)', () => {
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
      'offers',
      'conversionGoals',
      'brandLook',
      'writingSamples',
      'serviceAreas',
      'targetKeywords',
      'priorityPages',
      'competitorList',
    ])
  })
  it('uses profile.sections when non-empty (narrowing)', () => {
    expect(resolveSections({ sections: ['competitors'] })).toEqual(['competitors'])
  })
})

describe('buildClientContextFromBrain', () => {
  it('renders the whole context by default — sections AND undistributed Imported text', () => {
    const md = buildClientContextFromBrain(brain)
    expect(md).toContain('## Business snapshot')
    expect(md).toContain('## Voice & tone')
    expect(md).toContain('## Competitors')
    expect(md).toContain('undistributed raw notes') // raw/Imported included
  })
  it('EXCLUDES the dedicated Credentials field from the default', () => {
    const md = buildClientContextFromBrain(brain)
    expect(md).not.toContain('## Credentials')
    expect(md).not.toContain('hunter2')
  })
  it('includes Credentials only when a profile names the reserved credentials key', () => {
    const md = buildClientContextFromBrain(brain, { sections: ['credentials'] })
    expect(md).toContain('## Credentials')
    expect(md).toContain('hunter2')
  })
  it('narrows to a profile subset (and excludes Imported)', () => {
    const md = buildClientContextFromBrain(brain, { sections: ['competitors'] })
    expect(md).toContain('## Competitors')
    expect(md).not.toContain('## Business snapshot')
    expect(md).not.toContain('undistributed raw notes')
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
