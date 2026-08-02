import { logForumMention } from '../log'

const create = jest.fn()
const findMany = jest.fn()
const findUnique = jest.fn()

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    forumMention: {
      create: (...a: unknown[]) => create(...a),
      findMany: (...a: unknown[]) => findMany(...a),
    },
    clientAccount: { findUnique: (...a: unknown[]) => findUnique(...a) },
  },
}))

jest.mock('../sheet-mirror', () => ({ mirrorToSheet: jest.fn().mockResolvedValue(undefined) }))

beforeEach(() => jest.clearAllMocks())

describe('logForumMention', () => {
  const base = {
    clientAccountId: 'c1',
    platform: 'REDDIT' as const,
    threadUrl: 'https://reddit.com/r/x/1',
    snippet: 'looking for a recommendation',
  }

  it('returns isNew=true when the row inserts', async () => {
    create.mockResolvedValue({ id: 'm1' })
    const out = await logForumMention(base)
    expect(out).toEqual({ isNew: true, id: 'm1' })
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('returns isNew=false when the unique constraint rejects a duplicate', async () => {
    create.mockRejectedValue({ code: 'P2002' })
    const out = await logForumMention(base)
    expect(out.isNew).toBe(false)
  })

  it('does not mirror to the sheet for a duplicate', async () => {
    const { mirrorToSheet } = jest.requireMock('../sheet-mirror')
    create.mockRejectedValue({ code: 'P2002' })
    await logForumMention(base)
    expect(mirrorToSheet).not.toHaveBeenCalled()
  })
})
