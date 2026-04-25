import { encryptKey, decryptKey, maskKey } from '@/lib/agents/security/crypto'

describe('encryptKey / decryptKey', () => {
  const testKey = 'sk-ant-test-key-1234567890abcdef'

  beforeAll(() => {
    process.env.AGENT_ENCRYPTION_KEY = 'a'.repeat(64)
  })

  it('round-trips a key correctly', () => {
    const encrypted = encryptKey(testKey)
    expect(encrypted).not.toBe(testKey)
    expect(decryptKey(encrypted)).toBe(testKey)
  })

  it('produces different ciphertext each time (random IV)', () => {
    const enc1 = encryptKey(testKey)
    const enc2 = encryptKey(testKey)
    expect(enc1).not.toBe(enc2)
  })

  it('throws if AGENT_ENCRYPTION_KEY is missing', () => {
    const original = process.env.AGENT_ENCRYPTION_KEY
    delete process.env.AGENT_ENCRYPTION_KEY
    expect(() => encryptKey(testKey)).toThrow('AGENT_ENCRYPTION_KEY')
    process.env.AGENT_ENCRYPTION_KEY = original
  })
})

describe('maskKey', () => {
  it('masks middle characters showing only first 7 and last 4', () => {
    const masked = maskKey('sk-ant-api03-very-long-key-abcd')
    expect(masked).toBe('sk-ant-...abcd')
  })

  it('returns *** for very short keys', () => {
    expect(maskKey('short')).toBe('***')
  })
})
