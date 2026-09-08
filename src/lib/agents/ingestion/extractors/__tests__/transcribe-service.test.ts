const readFileMock = jest.fn()
jest.mock('fs/promises', () => ({ readFile: (...a: unknown[]) => readFileMock(...a) }))

import { isTranscribeServiceConfigured, transcribeViaService } from '../transcribe-service'

const OLD = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env = { ...OLD }
  readFileMock.mockResolvedValue(Buffer.from('audio-bytes'))
})
afterAll(() => {
  process.env = OLD
})

describe('isTranscribeServiceConfigured', () => {
  it('is true only when both url and token are set', () => {
    delete process.env.TRANSCRIBE_SERVICE_URL
    delete process.env.TRANSCRIBE_SERVICE_TOKEN
    expect(isTranscribeServiceConfigured()).toBe(false)
    process.env.TRANSCRIBE_SERVICE_URL = 'https://x'
    expect(isTranscribeServiceConfigured()).toBe(false)
    process.env.TRANSCRIBE_SERVICE_TOKEN = 't'
    expect(isTranscribeServiceConfigured()).toBe(true)
  })
})

describe('transcribeViaService', () => {
  beforeEach(() => {
    process.env.TRANSCRIBE_SERVICE_URL = 'https://svc.example.com/'
    process.env.TRANSCRIBE_SERVICE_TOKEN = 'secret'
  })

  it('POSTs to /transcribe with the bearer token and returns text', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: 'hello world' }),
    })
    global.fetch = fetchMock as unknown as typeof fetch
    const out = await transcribeViaService('/tmp/a.mp3')
    expect(out).toBe('hello world')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://svc.example.com/transcribe')
    expect((init as RequestInit).method).toBe('POST')
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer secret' })
  })

  it('throws on a non-2xx response', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 502,
      text: async () => 'upstream boom',
    }) as unknown as typeof fetch
    await expect(transcribeViaService('/tmp/a.mp3')).rejects.toThrow('502')
  })
})
