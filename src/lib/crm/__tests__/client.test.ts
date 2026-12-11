/**
 * @jest-environment node
 */
// crmFetch with the real implementation and a mocked fetch: a FormData body keeps fetch's own multipart
// Content-Type (R15), a JSON body still gets application/json.
const update = jest.fn(() => Promise.resolve())
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    ghlLocation: {
      findUnique: jest.fn(async () => ({ accessToken: 'enc', refreshToken: 'enc', tokenExpiresAt: new Date(Date.now() + 3_600_000) })),
      update: (...a: unknown[]) => (update as unknown as (...x: unknown[]) => Promise<void>)(...a),
    },
  },
}))
jest.mock('@/lib/agents/security/crypto', () => ({ decryptKey: () => 'tok', encryptKey: (v: string) => v }))

import { crmFetch } from '../client'

const fetchMock = jest.fn()
beforeEach(() => {
  jest.clearAllMocks()
  fetchMock.mockResolvedValue({ ok: false, status: 400 })
  global.fetch = fetchMock as unknown as typeof fetch
})

describe('crmFetch Content-Type', () => {
  it('does not set a Content-Type for FormData, so fetch writes the multipart boundary', async () => {
    const form = new FormData()
    form.set('file', new Blob(['x']), 'a.jpg')
    await crmFetch('loc1', '/medias/upload-file', { method: 'POST', body: form })
    const headers = fetchMock.mock.calls[0][1].headers as Headers
    expect(headers.has('Content-Type')).toBe(false)
    expect(headers.get('Authorization')).toBe('Bearer tok')
    expect(fetchMock.mock.calls[0][1].body).toBe(form)
  })

  it('still sets application/json for a string body', async () => {
    await crmFetch('loc1', '/x', { method: 'POST', body: '{}' })
    expect((fetchMock.mock.calls[0][1].headers as Headers).get('Content-Type')).toBe('application/json')
  })
})
