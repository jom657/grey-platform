const prismaMock = { clientAccount: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

import { applyBrainEdits, BrainApiError, SECTION_MAX_CHARS, updateClientAiContextSections } from '../brain-api'
import type { ClientBrain } from '../brain'

const base = (): ClientBrain => ({
  version: 1,
  core: { voiceTone: 'Warm, local' },
  extended: {},
  custom: [{ label: 'Seasonal offers', content: 'Spring tune-up' }],
  credentials: 'ssh root@host',
  legacy: 'old blob',
})

describe('applyBrainEdits', () => {
  it('appends to a fixed section by key', () => {
    const out = applyBrainEdits(base(), [{ section: 'voiceTone', mode: 'append', content: 'No slang.' }])
    expect(out.core.voiceTone).toBe('Warm, local\n\nNo slang.')
  })

  it('replaces a fixed section matched by label, case-insensitively', () => {
    const out = applyBrainEdits(base(), [{ section: 'voice & TONE', mode: 'replace', content: 'Formal' }])
    expect(out.core.voiceTone).toBe('Formal')
  })

  it('appends to an empty section without a leading gap', () => {
    const out = applyBrainEdits(base(), [{ section: 'competitors', mode: 'append', content: 'Acme' }])
    expect(out.extended.competitors).toBe('Acme')
  })

  it('updates an existing custom section and creates a new one', () => {
    const out = applyBrainEdits(base(), [
      { section: 'seasonal offers', mode: 'append', content: 'Fall flush' },
      { section: 'Service area notes', mode: 'replace', content: 'No calls past Round Rock' },
    ])
    expect(out.custom).toEqual([
      { label: 'Seasonal offers', content: 'Spring tune-up\n\nFall flush' },
      { label: 'Service area notes', content: 'No calls past Round Rock' },
    ])
  })

  it('edits a marketing section on a v1 brain that has no marketing bucket', () => {
    const input = base()
    expect(input.marketing).toBeUndefined()
    const out = applyBrainEdits(input, [{ section: 'offers', mode: 'replace', content: '10% off' }])
    expect(out.marketing?.offers).toBe('10% off')
    expect(input.marketing).toBeUndefined()
  })

  it('preserves credentials and legacy, and does not mutate the input', () => {
    const input = base()
    const out = applyBrainEdits(input, [{ section: 'voiceTone', mode: 'replace', content: 'x' }])
    expect(out.credentials).toBe('ssh root@host')
    expect(out.legacy).toBe('old blob')
    expect(input.core.voiceTone).toBe('Warm, local')
    expect(input.custom).toHaveLength(1)
  })

  it.each(['credentials', 'Credentials', 'legacy', 'Imported context'])('refuses to touch %s', (section) => {
    expect(() => applyBrainEdits(base(), [{ section, mode: 'replace', content: 'x' }])).toThrow(BrainApiError)
  })

  it('rejects a section that would exceed the cap', () => {
    const big = 'a'.repeat(SECTION_MAX_CHARS)
    expect(() => applyBrainEdits(base(), [{ section: 'voiceTone', mode: 'append', content: big }])).toThrow(/max 8000/)
  })
})

describe('updateClientAiContextSections', () => {
  beforeEach(() => jest.clearAllMocks())
  const row = (updatedAt?: string) => ({
    businessName: 'Acme',
    aiContext: null,
    brain: { version: 1, core: { voiceTone: 'Warm' }, extended: {}, updatedAt },
  })

  it('refuses a stale expectedUpdatedAt', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue(row('2026-01-01T00:00:00.000Z'))
    await expect(
      updateClientAiContextSections('c1', [{ section: 'voiceTone', mode: 'replace', content: 'x' }], {
        expectedUpdatedAt: 'older',
      })
    ).rejects.toThrow(BrainApiError)
    expect(prismaMock.clientAccount.update).not.toHaveBeenCalled()
  })

  it('MCP edits stamp source "agent" and by "API"', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue(row())
    await updateClientAiContextSections('c1', [{ section: 'voiceTone', mode: 'replace', content: 'Bold' }])
    const saved = prismaMock.clientAccount.update.mock.calls[0][0].data.brain
    expect(saved.version).toBe(2)
    expect(saved.sectionMeta.voiceTone).toMatchObject({ by: 'API', source: 'agent' })
  })

  it('uses the key owner name when given', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue(row())
    await updateClientAiContextSections('c1', [{ section: 'voiceTone', mode: 'replace', content: 'Bold' }], { by: 'Ann' })
    expect(prismaMock.clientAccount.update.mock.calls[0][0].data.brain.sectionMeta.voiceTone.by).toBe('Ann')
  })
})
