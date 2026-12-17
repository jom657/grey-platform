const prismaMock = { clientAccount: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/agents/auth', () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }),
}))
jest.mock('@/lib/auth', () => ({ auth: jest.fn().mockResolvedValue({ user: { id: 'u', name: 'Ann', email: 'a@x.com' } }) }))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

const draftFromWebsite = jest.fn()
const fillMany = jest.fn()
jest.mock('@/lib/clients/brain-fill', () => ({
  draftBrainFromWebsite: (...a: unknown[]) => draftFromWebsite(...a),
  fillBrainsFromWebsite: (...a: unknown[]) => fillMany(...a),
}))

import { getClientBrain, updateClientBrain, draftClientBrainFromWebsite, fillClientBrainsFromWebsite } from '@/actions/clients'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { emptyBrain, type ClientBrain } from '@/lib/clients/brain'

beforeEach(() => jest.clearAllMocks())

const full = (): ClientBrain => ({
  version: 1,
  core: { businessSnapshot: 'B', voiceTone: 'V', services: 'S', audience: 'A', dosDonts: 'D' },
  extended: {},
})

describe('getClientBrain', () => {
  it('returns a persisted brain as-is', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: full(), aiContext: null })
    const r = await getClientBrain('c1')
    expect(r.brain.core.voiceTone).toBe('V')
    expect(r.advancedSummary).toEqual({ ragDocs: 0, profile: 'Core (default)' })
  })
  it('lazily migrates a legacy aiContext blob into .legacy', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: null, aiContext: '# old' })
    const r = await getClientBrain('c1')
    expect(r.brain.legacy).toBe('# old')
  })
  it('returns an empty brain when nothing exists', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: null, aiContext: null })
    expect((await getClientBrain('c1')).brain).toEqual(emptyBrain())
  })
})

describe('updateClientBrain', () => {
  it('validates, writes brain + rendered aiContext mirror', async () => {
    prismaMock.clientAccount.update.mockResolvedValue({ id: 'c1' })
    const res = await updateClientBrain('c1', full())
    expect(res).toEqual({ ok: true })
    const arg = prismaMock.clientAccount.update.mock.calls[0][0]
    expect(arg.where).toEqual({ id: 'c1' })
    expect(arg.data.brain.core.voiceTone).toBe('V')
    expect(arg.data.brain.updatedAt).toEqual(expect.any(String))
    expect(arg.data.aiContext).toContain('## Voice & tone')
  })
  it('stamps changed sections with the signed-in name and writes version 2', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: full(), aiContext: null })
    prismaMock.clientAccount.update.mockResolvedValue({ id: 'c1' })
    const next = { ...full(), core: { ...full().core, voiceTone: 'Bold' } }
    await updateClientBrain('c1', next)
    const saved = prismaMock.clientAccount.update.mock.calls[0][0].data.brain
    expect(saved.version).toBe(2)
    expect(saved.sectionMeta.voiceTone).toMatchObject({ by: 'Ann', source: 'manual' })
    expect(saved.sectionMeta.audience).toBeUndefined()
  })
  it('returns a conflict error when expectedUpdatedAt is stale', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: { ...full(), updatedAt: 'T2' }, aiContext: null })
    const res = await updateClientBrain('c1', full(), 'T1')
    expect(res).toEqual({ error: 'This Brain changed. Reload to see the latest.' })
    expect(prismaMock.clientAccount.update).not.toHaveBeenCalled()
  })
  it('saves when expectedUpdatedAt matches', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: { ...full(), updatedAt: 'T1' }, aiContext: null })
    prismaMock.clientAccount.update.mockResolvedValue({ id: 'c1' })
    expect(await updateClientBrain('c1', full(), 'T1')).toEqual({ ok: true })
  })
  it("treats an empty expectedUpdatedAt as a conflict with any stored updatedAt", async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: { ...full(), updatedAt: 'T2' }, aiContext: null })
    const res = await updateClientBrain('c1', full(), '')
    expect(res).toEqual({ error: 'This Brain changed. Reload to see the latest.' })
    expect(prismaMock.clientAccount.update).not.toHaveBeenCalled()
  })
  it("saves an empty expectedUpdatedAt when nothing is stored yet", async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: null, aiContext: null })
    prismaMock.clientAccount.update.mockResolvedValue({ id: 'c1' })
    expect(await updateClientBrain('c1', full(), '')).toEqual({ ok: true })
  })
  it("stamps 'Team', never the email, when the user has no name", async () => {
    const { auth } = jest.requireMock('@/lib/auth')
    auth.mockResolvedValueOnce({ user: { id: 'u', email: 'a@x.com' } })
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: full(), aiContext: null })
    prismaMock.clientAccount.update.mockResolvedValue({ id: 'c1' })
    await updateClientBrain('c1', { ...full(), core: { ...full().core, voiceTone: 'Bold' } })
    const saved = prismaMock.clientAccount.update.mock.calls[0][0].data.brain
    expect(saved.sectionMeta.voiceTone.by).toBe('Team')
  })
  it('rejects an invalid brain without writing', async () => {
    const res = await updateClientBrain('c1', { version: 2 } as unknown as ClientBrain)
    expect('error' in res).toBe(true)
    expect(prismaMock.clientAccount.update).not.toHaveBeenCalled()
  })
})

describe('draftClientBrainFromWebsite', () => {
  it('returns the draft and saves nothing', async () => {
    draftFromWebsite.mockResolvedValue({ serviceAreas: ['Austin'] })
    expect(await draftClientBrainFromWebsite('c1')).toEqual({ draft: { serviceAreas: ['Austin'] } })
    expect(prismaMock.clientAccount.update).not.toHaveBeenCalled()
  })
  it('turns a thrown message into { error }', async () => {
    draftFromWebsite.mockRejectedValue(new Error("Add the client's website first."))
    expect(await draftClientBrainFromWebsite('c1')).toEqual({ error: "Add the client's website first." })
  })
  it('is refused for a non-admin before anything runs', async () => {
    ;(requireAdminOrManager as jest.Mock).mockRejectedValueOnce(new Error('Forbidden'))
    await expect(draftClientBrainFromWebsite('c1')).rejects.toThrow('Forbidden')
    expect(draftFromWebsite).not.toHaveBeenCalled()
  })
})

describe('review flags and the bulk fill action', () => {
  it('save drops needsReview from every stored sectionMeta entry, keeping by/at/source', async () => {
    const AT = '2026-12-01T00:00:00.000Z'
    const stored: ClientBrain = {
      ...full(),
      version: 2,
      sectionMeta: {
        businessSnapshot: { at: AT, by: 'x@team.test', source: 'website', needsReview: true },
        voiceTone: { at: AT, by: 'x@team.test', source: 'website', needsReview: true },
      },
    }
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: stored, aiContext: null })
    prismaMock.clientAccount.update.mockResolvedValue({ id: 'c1' })
    await updateClientBrain('c1', { ...stored, core: { ...stored.core, voiceTone: 'Bold' } })
    const saved = prismaMock.clientAccount.update.mock.calls[0][0].data.brain
    expect(saved.sectionMeta.businessSnapshot).toEqual({ at: AT, by: 'x@team.test', source: 'website' })
    expect(saved.sectionMeta.voiceTone.needsReview).toBeUndefined()
  })
  it('fillClientBrainsFromWebsite is team-only and passes the signed-in name', async () => {
    fillMany.mockResolvedValue({ filled: ['c1'], skipped: [] })
    await expect(fillClientBrainsFromWebsite(['c1'])).resolves.toEqual({ filled: ['c1'], skipped: [] })
    expect(requireAdminOrManager).toHaveBeenCalled()
    expect(fillMany).toHaveBeenCalledWith(['c1'], 'Ann', prismaMock, 'brain-fill-team')
  })
})
