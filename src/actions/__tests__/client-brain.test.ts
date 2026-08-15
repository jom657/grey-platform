const prismaMock = { clientAccount: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/agents/auth', () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }),
}))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

import { getClientBrain, updateClientBrain } from '@/actions/clients'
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
  it('rejects an invalid brain without writing', async () => {
    const res = await updateClientBrain('c1', { version: 2 } as unknown as ClientBrain)
    expect('error' in res).toBe(true)
    expect(prismaMock.clientAccount.update).not.toHaveBeenCalled()
  })
})
