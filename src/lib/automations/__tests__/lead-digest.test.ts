const sendSystem = jest.fn()
const findUniqueEnroll = jest.fn()
const findUniqueClient = jest.fn()
const findManyMentions = jest.fn()
const updateManyMentions = jest.fn()

jest.mock('@/lib/whatsapp/agent-send', () => ({
  sendSystemMessageToProject: (...a: unknown[]) => sendSystem(...a),
}))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    automationClient: { findUnique: (...a: unknown[]) => findUniqueEnroll(...a) },
    clientAccount: { findUnique: (...a: unknown[]) => findUniqueClient(...a) },
    forumMention: {
      findMany: (...a: unknown[]) => findManyMentions(...a),
      updateMany: (...a: unknown[]) => updateManyMentions(...a),
    },
  },
}))

import { formatLeadDigest, maybeSendLeadDigest } from '../lead-digest'

const mention = (n: number) => ({
  id: `m${n}`,
  snippet: `Someone in Sandpoint needs a plumber #${n}`,
  threadUrl: `https://facebook.com/groups/x/posts/${n}`,
  platform: 'FACEBOOK_GROUP',
})

beforeEach(() => jest.clearAllMocks())

describe('formatLeadDigest', () => {
  it('uses a singular header for one lead', () => {
    const body = formatLeadDigest('Big Red', [mention(1)])
    expect(body).toContain('🔎 1 new local lead for Big Red')
    expect(body).not.toContain('leads for')
  })

  it('pluralizes and lists each thread with its url', () => {
    const body = formatLeadDigest('Big Red', [mention(1), mention(2), mention(3)])
    expect(body).toContain('🔎 3 new local leads for Big Red')
    expect(body).toContain('1. ')
    expect(body).toContain('https://facebook.com/groups/x/posts/1')
    expect(body).toContain('3. ')
  })

  it('lists only the first 10 and shows an overflow line', () => {
    const body = formatLeadDigest(
      'Big Red',
      Array.from({ length: 14 }, (_, i) => mention(i + 1)),
    )
    expect(body).toContain('10. ')
    expect(body).not.toContain('11. ')
    expect(body).toContain('…and 4 more in the portal')
  })

  it('caps the body at 4000 chars', () => {
    const long = Array.from({ length: 400 }, (_, i) => ({
      snippet: 'x'.repeat(300),
      threadUrl: `https://facebook.com/groups/x/posts/${i}`,
      platform: 'FACEBOOK_GROUP',
    }))
    expect(formatLeadDigest('Big Red', long).length).toBeLessThanOrEqual(4000)
  })
})

describe('maybeSendLeadDigest', () => {
  const base = { automationId: 'a1', clientAccountId: 'c1', clientName: 'Big Red', since: new Date(0) }

  it('does nothing when the client is not opted in', async () => {
    findUniqueEnroll.mockResolvedValue({ whatsappDigest: false })
    await maybeSendLeadDigest(base)
    expect(sendSystem).not.toHaveBeenCalled()
  })

  it('does nothing when the client has no linked project', async () => {
    findUniqueEnroll.mockResolvedValue({ whatsappDigest: true })
    findUniqueClient.mockResolvedValue({ project: null })
    await maybeSendLeadDigest(base)
    expect(sendSystem).not.toHaveBeenCalled()
  })

  it('does nothing when no new mentions were logged this run', async () => {
    findUniqueEnroll.mockResolvedValue({ whatsappDigest: true })
    findUniqueClient.mockResolvedValue({ project: { id: 'p1' } })
    findManyMentions.mockResolvedValue([])
    await maybeSendLeadDigest(base)
    expect(sendSystem).not.toHaveBeenCalled()
  })

  it('sends the digest to the client project on the happy path', async () => {
    findUniqueEnroll.mockResolvedValue({ whatsappDigest: true })
    findUniqueClient.mockResolvedValue({ project: { id: 'p1' } })
    findManyMentions.mockResolvedValue([mention(1), mention(2)])
    sendSystem.mockResolvedValue({ ok: true, messageId: 'w1', groupName: 'Big Red GC' })

    await maybeSendLeadDigest(base)

    expect(sendSystem).toHaveBeenCalledTimes(1)
    const arg = sendSystem.mock.calls[0][0]
    expect(arg.projectId).toBe('p1')
    expect(arg.body).toContain('🔎 2 new local leads for Big Red')
    // Only threads found after `since` are queried.
    expect(findManyMentions.mock.calls[0][0].where).toMatchObject({
      clientAccountId: 'c1',
      status: 'NEW',
      foundAt: { gt: base.since },
    })
    // Sent threads get stamped so they show "Sent" and aren't re-sent.
    expect(updateManyMentions).toHaveBeenCalledTimes(1)
    const upd = updateManyMentions.mock.calls[0][0]
    expect(upd.where.id.in).toEqual(['m1', 'm2'])
    expect(upd.data.whatsappSentAt).toBeInstanceOf(Date)
  })

  it('does NOT stamp when the send fails', async () => {
    findUniqueEnroll.mockResolvedValue({ whatsappDigest: true })
    findUniqueClient.mockResolvedValue({ project: { id: 'p1' } })
    findManyMentions.mockResolvedValue([mention(1)])
    sendSystem.mockResolvedValue({ ok: false, code: 'SEND_FAILED', error: 'boom' })
    await maybeSendLeadDigest(base)
    expect(updateManyMentions).not.toHaveBeenCalled()
  })

  it('never throws when the send path errors', async () => {
    findUniqueEnroll.mockResolvedValue({ whatsappDigest: true })
    findUniqueClient.mockResolvedValue({ project: { id: 'p1' } })
    findManyMentions.mockResolvedValue([mention(1)])
    sendSystem.mockResolvedValue({ ok: false, code: 'SEND_FAILED', error: 'boom' })
    await expect(maybeSendLeadDigest(base)).resolves.toBeUndefined()
  })
})
