const prismaMock = { clientAccount: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
const runSidecarPrompt = jest.fn()
jest.mock('@/lib/agents/skills/sidecar', () => ({ runSidecarPrompt: (...a: unknown[]) => runSidecarPrompt(...a) }))
const sidecarConfigured = jest.fn()
jest.mock('@/lib/agents/skills/sidecar-request', () => ({ sidecarConfigured: () => sidecarConfigured() }))

import {
  BRAIN_FILL_TIMEOUT_MS,
  buildFillPrompt,
  draftBrainFromFacts,
  draftBrainFromWebsite,
  fillBrainsFromWebsite,
  mergeDraft,
  parseFillResult,
} from '@/lib/clients/brain-fill'
import { emptyBrain, type ClientBrain } from '@/lib/clients/brain'

beforeEach(() => {
  jest.resetAllMocks()
  sidecarConfigured.mockReturnValue(true)
})

describe('parseFillResult', () => {
  it('reads fenced JSON', () => {
    const out = '```json\n{"core":{"businessSnapshot":"Plumber in Austin"},"serviceAreas":["Austin","Round Rock"]}\n```'
    expect(parseFillResult(out)).toEqual({
      core: { businessSnapshot: 'Plumber in Austin' },
      serviceAreas: ['Austin', 'Round Rock'],
    })
  })

  it('drops invalid list entries', () => {
    const out = JSON.stringify({
      targetKeywords: [{ url: 'https://x.test' }, { keyword: 'drain cleaning', url: 'https://x.test/d' }, 'junk', { keyword: 'x'.repeat(200) }],
    })
    expect(parseFillResult(out)).toEqual({ targetKeywords: [{ keyword: 'drain cleaning', url: 'https://x.test/d' }] })
  })

  it('keeps only http(s) links: a bad url is dropped, the entry stays', () => {
    const out = JSON.stringify({
      targetKeywords: [
        { keyword: 'a', url: 'javascript:alert(1)' },
        { keyword: 'b', url: 'data:text/html,x' },
        { keyword: 'c', url: 'https://ok.test/p' },
        { keyword: 'd', url: 'ftp://x.test' },
      ],
      priorityPages: [
        { url: 'javascript:alert(1)', purpose: 'bad' },
        { url: 'http://ok.test/a', purpose: 'good' },
      ],
      competitorList: [
        { name: 'Acme', website: 'javascript:x' },
        { name: 'Beta', website: 'https://beta.test' },
      ],
    })
    expect(parseFillResult(out)).toEqual({
      targetKeywords: [{ keyword: 'a' }, { keyword: 'b' }, { keyword: 'c', url: 'https://ok.test/p' }, { keyword: 'd' }],
      priorityPages: [{ url: 'http://ok.test/a', purpose: 'good' }],
      competitorList: [{ name: 'Acme' }, { name: 'Beta', website: 'https://beta.test' }],
    })
  })

  it('strips newlines and pipes from list items', () => {
    const d = parseFillResult(JSON.stringify({ serviceAreas: ['Aus|tin\nTX'], targetKeywords: [{ keyword: 'x | y\r\nz' }] }))!
    expect(d.serviceAreas).toEqual(['Aus tin TX'])
    expect(d.targetKeywords).toEqual([{ keyword: 'x y z' }])
  })

  it('returns null for prose', () => {
    expect(parseFillResult("Sorry, I couldn't read that site.")).toBeNull()
  })

  it('returns null when nothing usable remains', () => {
    expect(parseFillResult('{"core":{"businessSnapshot":"  "},"serviceAreas":[]}')).toBeNull()
  })

  it('never lets credentials, sectionMeta, legacy or updatedAt through', () => {
    const out = JSON.stringify({
      core: { businessSnapshot: 'Ok' },
      credentials: 'root:pw',
      legacy: 'x',
      updatedAt: '2020',
      sectionMeta: { core: { at: 'a', by: 'b' } },
    })
    const d = parseFillResult(out)!
    expect(Object.keys(d)).toEqual(['core'])
  })

  it('caps list lengths and trims strings to the schema limits', () => {
    const areas = Array.from({ length: 80 }, (_, i) => `Town ${i}`)
    const d = parseFillResult(JSON.stringify({ serviceAreas: areas, core: { voiceTone: 'v'.repeat(9000) } }))!
    expect(d.serviceAreas).toHaveLength(50)
    expect(d.core).toBeUndefined()
  })
})

describe('mergeDraft', () => {
  const base = (): ClientBrain => ({
    ...emptyBrain(),
    version: 2,
    core: { businessSnapshot: 'Mine' },
    credentials: 'secret',
    legacy: 'old',
    sectionMeta: { voiceTone: { at: 'a', by: 'b' } },
    serviceAreas: ['Dallas'],
  })
  const draft = { core: { businessSnapshot: 'Theirs', voiceTone: 'Warm' }, serviceAreas: ['Austin'], targetKeywords: [{ keyword: 'k' }] }

  it('emptyOnly keeps filled sections', () => {
    const out = mergeDraft(base(), draft, { emptyOnly: true })
    expect(out.core.businessSnapshot).toBe('Mine')
    expect(out.core.voiceTone).toBe('Warm')
    expect(out.serviceAreas).toEqual(['Dallas'])
    expect(out.targetKeywords).toEqual([{ keyword: 'k' }])
  })

  it('replace overwrites', () => {
    const out = mergeDraft(base(), draft, { emptyOnly: false })
    expect(out.core.businessSnapshot).toBe('Theirs')
    expect(out.serviceAreas).toEqual(['Austin'])
  })

  it('never touches credentials, sectionMeta or legacy', () => {
    const out = mergeDraft(base(), draft, { emptyOnly: false })
    expect(out.credentials).toBe('secret')
    expect(out.legacy).toBe('old')
    expect(out.sectionMeta).toEqual({ voiceTone: { at: 'a', by: 'b' } })
  })
})

describe('buildFillPrompt', () => {
  it('states the same list caps the parser enforces', () => {
    const p = buildFillPrompt({ businessName: 'A', website: 'https://a.test', serviceArea: null })
    expect(p).toMatch(/serviceAreas[^\n]*up to 50/)
    expect(p).toMatch(/targetKeywords[^\n]*up to 50/)
    expect(p).toMatch(/priorityPages[^\n]*up to 30/)
    expect(p).toMatch(/competitorList[^\n]*up to 20/)
    expect(p).toMatch(/serviceList[^\n]*up to 25/)
  })

  it('names the site and forbids inventing facts', () => {
    const p = buildFillPrompt({ businessName: 'Acme', website: 'https://acme.test', serviceArea: 'Austin' })
    expect(p).toContain('https://acme.test')
    expect(p).toMatch(/never invent/i)
    expect(p).toContain('businessSnapshot')
  })
})

describe('draftBrainFromFacts', () => {
  const c = { businessName: 'Acme', website: 'acme.test', serviceArea: null }

  it('throws without a website', async () => {
    await expect(draftBrainFromFacts({ ...c, website: null })).rejects.toThrow("Add the client's website first.")
    expect(runSidecarPrompt).not.toHaveBeenCalled()
  })

  it("throws without the sidecar", async () => {
    sidecarConfigured.mockReturnValue(false)
    await expect(draftBrainFromFacts(c)).rejects.toThrow("The Claude Code sidecar isn't set up.")
  })

  it('throws the fallback message on unusable output', async () => {
    runSidecarPrompt.mockResolvedValue('no json here')
    await expect(draftBrainFromFacts(c)).rejects.toThrow("Couldn't draft from the website. Fill it in by hand.")
  })

  it('calls the sidecar as brain-fill with a scheme-prefixed site and returns the draft', async () => {
    runSidecarPrompt.mockResolvedValue('{"core":{"audience":"Homeowners"}}')
    await expect(draftBrainFromFacts(c)).resolves.toEqual({ core: { audience: 'Homeowners' } })
    const arg = runSidecarPrompt.mock.calls[0][0]
    expect(arg.skillName).toBe('brain-fill')
    expect(arg.prompt).toContain('https://acme.test')
  })

  it('passes BRAIN_FILL_TIMEOUT_MS to the sidecar', async () => {
    runSidecarPrompt.mockResolvedValue('{"core":{"audience":"Homeowners"}}')
    await draftBrainFromFacts(c)
    expect(BRAIN_FILL_TIMEOUT_MS).toBe(180_000)
    expect(runSidecarPrompt.mock.calls[0][0].timeoutMs).toBe(BRAIN_FILL_TIMEOUT_MS)
  })
})

describe('draftBrainFromWebsite', () => {
  it('throws without a website', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ businessName: 'A', website: null, serviceArea: null })
    await expect(draftBrainFromWebsite('c1')).rejects.toThrow("Add the client's website first.")
  })

  it('throws on a sidecar error and leaves the stored brain untouched', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ businessName: 'A', website: 'a.test', serviceArea: null })
    runSidecarPrompt.mockRejectedValue(new Error('boom'))
    await expect(draftBrainFromWebsite('c1')).rejects.toThrow()
    expect(prismaMock.clientAccount.update).not.toHaveBeenCalled()
  })

  it("is our team's own fill: its usage has the team source", async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ businessName: 'A', website: 'a.test', serviceArea: null })
    runSidecarPrompt.mockResolvedValue('{"core":{"audience":"Homeowners"}}')
    await draftBrainFromWebsite('c1')
    expect(runSidecarPrompt.mock.calls[0][0].usage).toEqual({ source: 'brain-fill-team', clientAccountId: 'c1' })
  })

  it('throws when the client does not exist', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue(null)
    await expect(draftBrainFromWebsite('nope')).rejects.toThrow('Client not found')
  })
})

describe('fillBrainsFromWebsite', () => {
  const AT = '2026-12-01T00:00:00.000Z'
  const mkDb = (rows: Record<string, unknown>) => {
    const findFirst = jest.fn(async ({ where }: { where: { id: string } }) => rows[where.id] ?? null)
    const update = jest.fn<Promise<{ count: number }>, [unknown]>(async () => ({ count: 1 }))
    return { db: { clientAccount: { findFirst, updateMany: update } }, findFirst, update }
  }
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'c1',
    businessName: 'Acme',
    website: 'acme.test',
    serviceArea: null,
    brain: null,
    aiContext: null,
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...over,
  })
  const draftJson = JSON.stringify({
    core: { businessSnapshot: 'Drafted snapshot', voiceTone: 'Drafted tone' },
    serviceAreas: ['Austin'],
  })

  it('bulk fill only fills empty sections and flags needsReview', async () => {
    const filledBrain: ClientBrain = {
      ...emptyBrain(),
      version: 2,
      core: { businessSnapshot: 'Mine', voiceTone: '' },
      credentials: 'wifi: secret',
      legacy: 'old blob',
      sectionMeta: { businessSnapshot: { at: AT, by: 'Sam', source: 'manual' } },
    }
    const { db, update } = mkDb({ c1: row({ brain: filledBrain }) })
    runSidecarPrompt.mockResolvedValue(draftJson)
    const res = await fillBrainsFromWebsite(['c1'], 'Ann', db as never)
    expect(res).toEqual({ filled: ['c1'], skipped: [] })
    const saved = (update.mock.calls[0] as unknown as [{ data: { brain: ClientBrain; aiContext: string } }])[0].data
    expect(saved.brain.core.businessSnapshot).toBe('Mine')
    expect(saved.brain.core.voiceTone).toBe('Drafted tone')
    expect(saved.brain.serviceAreas).toEqual(['Austin'])
    expect(saved.brain.credentials).toBe('wifi: secret')
    expect(saved.brain.legacy).toBe('old blob')
    expect(saved.brain.sectionMeta?.voiceTone).toMatchObject({ by: 'Ann', source: 'website', needsReview: true })
    expect(saved.brain.sectionMeta?.serviceAreas).toMatchObject({ source: 'website', needsReview: true })
    expect(saved.brain.sectionMeta?.businessSnapshot).toEqual({ at: AT, by: 'Sam', source: 'manual' })
    expect(saved.aiContext).toContain('Drafted tone')
  })

  it('bulk fill skips clients without a website with a reason', async () => {
    const { db, update } = mkDb({ c1: row({ website: null }), c2: row({ id: 'c2' }) })
    runSidecarPrompt.mockResolvedValue(draftJson)
    const res = await fillBrainsFromWebsite(['c1', 'c2', 'nope'], 'Ann', db as never)
    expect(res.filled).toEqual(['c2'])
    expect(res.skipped).toEqual([
      { id: 'c1', reason: "Add the client's website first." },
      { id: 'nope', reason: 'Client not found' },
    ])
    expect(runSidecarPrompt).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('bulk fill caps at 25', async () => {
    const ids = Array.from({ length: 27 }, (_, i) => `c${i}`)
    const rows = Object.fromEntries(ids.map((id) => [id, row({ id })]))
    const { db } = mkDb(rows)
    runSidecarPrompt.mockResolvedValue(draftJson)
    const res = await fillBrainsFromWebsite(ids, 'Ann', db as never)
    expect(res.filled).toHaveLength(25)
    expect(res.skipped).toEqual([
      { id: 'c25', reason: 'Over the 25 limit' },
      { id: 'c26', reason: 'Over the 25 limit' },
    ])
    expect(runSidecarPrompt).toHaveBeenCalledTimes(25)
  })

  it('bulk fill skips a stored brain that fails the schema and never overwrites it', async () => {
    const { db, update } = mkDb({ c1: row({ brain: { version: 2, core: 'junk' } }) })
    runSidecarPrompt.mockResolvedValue(draftJson)
    const res = await fillBrainsFromWebsite(['c1'], 'Ann', db as never)
    expect(res.filled).toEqual([])
    expect(res.skipped[0].id).toBe('c1')
    expect(update).not.toHaveBeenCalled()
  })

  it('a sidecar error on one client skips it and the run continues', async () => {
    const { db } = mkDb({ c1: row(), c2: row({ id: 'c2' }) })
    runSidecarPrompt.mockRejectedValueOnce(new Error('sidecar 502 at http://internal')).mockResolvedValueOnce(draftJson)
    const res = await fillBrainsFromWebsite(['c1', 'c2'], 'Ann', db as never)
    expect(res.filled).toEqual(['c2'])
    expect(res.skipped).toEqual([{ id: 'c1', reason: "Couldn't draft from the website. Fill it in by hand." }])
  })

  it('skips a client whose drafted sections are all filled already and writes nothing', async () => {
    const b: ClientBrain = { ...emptyBrain(), version: 2, core: { businessSnapshot: 'A', voiceTone: 'B' }, serviceAreas: ['X'] }
    const { db, update } = mkDb({ c1: row({ brain: b }) })
    runSidecarPrompt.mockResolvedValue(draftJson)
    const res = await fillBrainsFromWebsite(['c1'], 'Ann', db as never)
    expect(res.filled).toEqual([])
    expect(res.skipped).toHaveLength(1)
    expect(update).not.toHaveBeenCalled()
  })

  it('flags a drafted serviceList with serviceListSource website, even when it is the only change', async () => {
    const b: ClientBrain = { ...emptyBrain(), version: 2, core: { businessSnapshot: 'A', voiceTone: 'B' }, serviceAreas: ['X'] }
    const { db, update } = mkDb({ c1: row({ brain: b }) })
    runSidecarPrompt.mockResolvedValue(JSON.stringify({ serviceList: ['Drain Cleaning'] }))
    const res = await fillBrainsFromWebsite(['c1'], 'Ann', db as never)
    expect(res.filled).toEqual(['c1'])
    const saved = (update.mock.calls[0] as unknown as [{ data: { brain: ClientBrain } }])[0].data.brain
    expect(saved.serviceList).toEqual(['Drain Cleaning'])
    expect(saved.serviceListSource).toBe('website')
  })

  it('keeps an edit saved while the draft ran, and writes with a compare-and-set on updatedAt', async () => {
    const t0 = new Date('2026-12-01T00:00:00Z')
    const t1 = new Date('2026-12-01T00:05:00Z')
    const before: ClientBrain = { ...emptyBrain(), version: 2, core: { businessSnapshot: '', voiceTone: '' } }
    const during: ClientBrain = { ...emptyBrain(), version: 2, core: { businessSnapshot: 'Edited meanwhile', voiceTone: '' }, credentials: 'new secret' }
    const { db, findFirst, update } = mkDb({})
    findFirst.mockResolvedValueOnce(row({ brain: before, updatedAt: t0 })).mockResolvedValueOnce(row({ brain: during, updatedAt: t1 }))
    runSidecarPrompt.mockResolvedValue(draftJson)
    const res = await fillBrainsFromWebsite(['c1'], 'Ann', db as never)
    expect(res.filled).toEqual(['c1'])
    const arg = (update.mock.calls[0] as unknown as [{ where: unknown; data: { brain: ClientBrain } }])[0]
    expect(arg.where).toEqual({ id: 'c1', updatedAt: t1 })
    expect(arg.data.brain.core.businessSnapshot).toBe('Edited meanwhile')
    expect(arg.data.brain.core.voiceTone).toBe('Drafted tone')
    expect(arg.data.brain.credentials).toBe('new secret')
  })

  it('skips with a reason when the row changed between the re-read and the write (count 0)', async () => {
    const { db, update } = mkDb({ c1: row() })
    update.mockResolvedValue({ count: 0 })
    runSidecarPrompt.mockResolvedValue(draftJson)
    const res = await fillBrainsFromWebsite(['c1'], 'Ann', db as never)
    expect(res).toEqual({ filled: [], skipped: [{ id: 'c1', reason: 'Changed while drafting, try again' }] })
  })
})
