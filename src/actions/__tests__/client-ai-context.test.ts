const prismaMock = { clientAccount: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/agents/auth', () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }),
}))
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

import { getClientAiContext, updateClientAiContext } from '@/actions/clients'

describe('client ai context actions', () => {
  beforeEach(() => jest.clearAllMocks())

  it('reads aiContext', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ aiContext: '# Voice' })
    await expect(getClientAiContext('c1')).resolves.toEqual({ aiContext: '# Voice' })
  })

  it('returns null when no row / no context', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue(null)
    await expect(getClientAiContext('c1')).resolves.toEqual({ aiContext: null })
  })

  it('updates aiContext and returns ok', async () => {
    prismaMock.clientAccount.update.mockResolvedValue({ id: 'c1' })
    const res = await updateClientAiContext('c1', '# Brand voice\n- warm')
    expect(res).toEqual({ ok: true })
    expect(prismaMock.clientAccount.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { aiContext: '# Brand voice\n- warm' },
    })
  })

  it('rejects an over-long value', async () => {
    const res = await updateClientAiContext('c1', 'x'.repeat(32769))
    expect('error' in res).toBe(true)
    expect(prismaMock.clientAccount.update).not.toHaveBeenCalled()
  })
})
