const prismaMock = { clientAccount: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

import { applyBrainEdits, BrainApiError, SECTION_MAX_CHARS, readClientAiContext, updateClientAiContextSections } from '../brain-api'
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

describe('applyBrainEdits lists', () => {
  it('append to targetKeywords parses "kw | url" lines and dedupes', () => {
    const input: ClientBrain = { ...base(), targetKeywords: [{ keyword: 'AC repair', url: 'https://a.com/ac' }] }
    const out = applyBrainEdits(input, [
      {
        section: 'targetKeywords',
        mode: 'append',
        content: '- ac repair | https://a.com/other\n- furnace install | https://a.com/furnace\n2. heat pump',
      },
    ])
    expect(out.targetKeywords).toEqual([
      { keyword: 'AC repair', url: 'https://a.com/ac' },
      { keyword: 'furnace install', url: 'https://a.com/furnace' },
      { keyword: 'heat pump' },
    ])
    expect(input.targetKeywords).toHaveLength(1)
  })

  it('replace sets a list by label; empty content clears it', () => {
    const out = applyBrainEdits(base(), [{ section: 'Service areas', mode: 'replace', content: 'Austin\nRound Rock' }])
    expect(out.serviceAreas).toEqual(['Austin', 'Round Rock'])
    const cleared = applyBrainEdits(out, [{ section: 'serviceAreas', mode: 'replace', content: '' }])
    expect(cleared.serviceAreas).toEqual([])
  })

  it('handles priorityPages and competitorList pairs', () => {
    const out = applyBrainEdits(base(), [
      { section: 'priorityPages', mode: 'replace', content: 'https://a.com/ac | Main AC page' },
      { section: 'competitorList', mode: 'replace', content: 'Acme | https://acme.com\nBeta' },
    ])
    expect(out.priorityPages).toEqual([{ url: 'https://a.com/ac', purpose: 'Main AC page' }])
    expect(out.competitorList).toEqual([{ name: 'Acme', website: 'https://acme.com' }, { name: 'Beta' }])
  })

  it('rejects non-http(s) URLs, naming the list', () => {
    expect(() =>
      applyBrainEdits(base(), [{ section: 'targetKeywords', mode: 'replace', content: 'x | javascript:alert(1)' }])
    ).toThrow(/Target keywords.*http/)
    expect(() =>
      applyBrainEdits(base(), [{ section: 'priorityPages', mode: 'replace', content: 'not a url | home' }])
    ).toThrow(/Priority pages.*http/)
  })

  it('rejects over-long entries and too many entries, naming the list', () => {
    expect(() =>
      applyBrainEdits(base(), [{ section: 'serviceAreas', mode: 'replace', content: 'a'.repeat(81) }])
    ).toThrow(/Service areas.*80/)
    expect(() =>
      applyBrainEdits(base(), [{ section: 'competitorList', mode: 'replace', content: 'n'.repeat(81) }])
    ).toThrow(/Competitors \(list\).*80/)
    const many = Array.from({ length: 21 }, (_, i) => `Comp ${i}`).join('\n')
    expect(() => applyBrainEdits(base(), [{ section: 'competitorList', mode: 'replace', content: many }])).toThrow(
      /Competitors \(list\).*max 20/
    )
    const input: ClientBrain = { ...base(), competitorList: Array.from({ length: 20 }, (_, i) => ({ name: `C${i}` })) }
    expect(() => applyBrainEdits(input, [{ section: 'competitorList', mode: 'append', content: 'One more' }])).toThrow(
      /max 20/
    )
  })
})

describe('view', () => {
  beforeEach(() => jest.clearAllMocks())

  it('includes marketing sections and lists, pairs as "a — b"', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({
      businessName: 'Acme',
      aiContext: null,
      brain: {
        version: 2,
        core: {},
        extended: {},
        marketing: { offers: '10% off' },
        serviceAreas: ['Austin'],
        targetKeywords: [{ keyword: 'ac repair', url: 'https://a.com/ac' }, { keyword: 'heat pump' }],
        credentials: 'ssh root@host',
      },
    })
    const v = await readClientAiContext('c1')
    expect(v.sections.find((s) => s.key === 'offers')).toMatchObject({ group: 'marketing', content: '10% off' })
    expect(v.lists.find((l) => l.key === 'serviceAreas')?.items).toEqual(['Austin'])
    expect(v.lists.find((l) => l.key === 'targetKeywords')?.items).toEqual(['ac repair — https://a.com/ac', 'heat pump'])
    expect(JSON.stringify(v)).not.toContain('ssh root')
  })

  it('a v1 brain with no marketing bucket and no lists reads as empty, without throwing', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({
      businessName: 'Acme',
      aiContext: null,
      brain: { version: 1, core: { voiceTone: 'Warm' }, extended: {} },
    })
    const v = await readClientAiContext('c1')
    expect(v.sections.filter((s) => s.group === 'marketing').map((s) => s.content)).toEqual(['', '', '', ''])
    expect(v.lists).toHaveLength(4)
    expect(v.lists.every((l) => l.items.length === 0)).toBe(true)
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

  it('stamps source "intake" when asked', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue(row())
    await updateClientAiContextSections('c1', [{ section: 'businessSnapshot', mode: 'append', content: 'Roofs' }], {
      by: 'Ann',
      source: 'intake',
    })
    expect(prismaMock.clientAccount.update.mock.calls[0][0].data.brain.sectionMeta.businessSnapshot).toMatchObject({
      by: 'Ann',
      source: 'intake',
    })
  })
})
