/**
 * @jest-environment node
 */
import { signAgentRunToken, verifyAgentRunToken } from '@/lib/agency-agents/run-token'
import { UPLOAD_START_TTL_MS, signUploadToken, uploadsConfigured, verifyUploadToken } from '../upload-token'

const OLD = process.env.AUTH_SECRET
beforeEach(() => {
  process.env.AUTH_SECRET = 'test-secret'
})
afterAll(() => {
  if (OLD === undefined) delete process.env.AUTH_SECRET
  else process.env.AUTH_SECRET = OLD
})

describe('upload tokens', () => {
  it('round-trips, and refuses tampering, expiry and another purpose', () => {
    const t = signUploadToken({ fileId: 'f1', agencyId: 'A', clientAccountId: 'c1' }, 0)!
    expect(verifyUploadToken(t, 1000)).toMatchObject({ fileId: 'f1', agencyId: 'A', clientAccountId: 'c1', exp: UPLOAD_START_TTL_MS })
    expect(verifyUploadToken(t, UPLOAD_START_TTL_MS + 1)).toBeNull()
    // The payload is base64url, so "f1" never appears literally: swap it in the decoded payload.
    const [payload, sig] = t.split('.')
    const swapped = Buffer.from(Buffer.from(payload, 'base64url').toString().replace('f1', 'f2')).toString('base64url')
    expect(swapped).not.toBe(payload)
    expect(verifyUploadToken(`${swapped}.${sig}`, 1000)).toBeNull()
    expect(verifyUploadToken(signAgentRunToken({ agencyId: 'A', clientAccountId: 'c1', chatId: 'x', agentKey: 'assistant', access: 'TEAM' }, { now: 0 })!, 1000)).toBeNull()
  })

  it('is refused as an agent run token (the reverse purpose check)', () => {
    const t = signUploadToken({ fileId: 'f1', agencyId: 'A', clientAccountId: 'c1' })!
    expect(verifyAgentRunToken(t)).toBeNull()
  })

  it('refuses a payload with another agency, and one with a longer life than we issue', () => {
    const t = signUploadToken({ fileId: 'f1', agencyId: 'A', clientAccountId: 'c1' }, 0)!
    const [, mac] = t.split('.')
    const forged = Buffer.from(JSON.stringify({ fileId: 'f1', agencyId: 'B', clientAccountId: 'c1', exp: UPLOAD_START_TTL_MS })).toString('base64url')
    expect(verifyUploadToken(`${forged}.${mac}`, 1000)).toBeNull()
    const long = signUploadToken({ fileId: 'f1', agencyId: 'A', clientAccountId: 'c1' }, 10 * UPLOAD_START_TTL_MS)!
    expect(verifyUploadToken(long, 0)).toBeNull()
  })

  it('refuses empty, malformed and other-secret tokens', () => {
    const t = signUploadToken({ fileId: 'f1', agencyId: 'A', clientAccountId: 'c1' }, 0)!
    expect(verifyUploadToken('', 1000)).toBeNull()
    expect(verifyUploadToken('abc', 1000)).toBeNull()
    expect(verifyUploadToken('a.b.c', 1000)).toBeNull()
    process.env.AUTH_SECRET = 'another-secret'
    expect(verifyUploadToken(t, 1000)).toBeNull()
  })

  it('is null without AUTH_SECRET, and verify refuses everything', () => {
    const t = signUploadToken({ fileId: 'f1', agencyId: 'A', clientAccountId: 'c1' }, 0)!
    delete process.env.AUTH_SECRET
    expect(uploadsConfigured()).toBe(false)
    expect(signUploadToken({ fileId: 'f1', agencyId: 'A', clientAccountId: 'c1' }, 0)).toBeNull()
    expect(verifyUploadToken(t, 1000)).toBeNull()
  })
})
