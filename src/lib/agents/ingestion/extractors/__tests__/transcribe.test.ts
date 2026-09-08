const isConfigured = jest.fn()
const viaService = jest.fn()
const viaOpenAI = jest.fn()

jest.mock('../transcribe-service', () => ({
  isTranscribeServiceConfigured: () => isConfigured(),
  transcribeViaService: (...a: unknown[]) => viaService(...a),
}))
jest.mock('../openai-transcribe', () => ({
  transcribeWithOpenAI: (...a: unknown[]) => viaOpenAI(...a),
}))

import { transcribeFile } from '../transcribe'

const OLD = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env = { ...OLD }
})
afterAll(() => {
  process.env = OLD
})

it('uses the service when configured and it succeeds', async () => {
  isConfigured.mockReturnValue(true)
  viaService.mockResolvedValue('svc text')
  const out = await transcribeFile('/tmp/a.mp3')
  expect(out).toBe('svc text')
  expect(viaOpenAI).not.toHaveBeenCalled()
})

it('falls back to OpenAI when the service throws and a key is set', async () => {
  isConfigured.mockReturnValue(true)
  viaService.mockRejectedValue(new Error('svc down'))
  process.env.OPENAI_API_KEY = 'sk-test'
  viaOpenAI.mockResolvedValue('openai text')
  const out = await transcribeFile('/tmp/a.mp3')
  expect(out).toBe('openai text')
})

it('rethrows the service error when no OpenAI key is set', async () => {
  isConfigured.mockReturnValue(true)
  viaService.mockRejectedValue(new Error('svc down'))
  delete process.env.OPENAI_API_KEY
  await expect(transcribeFile('/tmp/a.mp3')).rejects.toThrow('svc down')
  expect(viaOpenAI).not.toHaveBeenCalled()
})

it('uses OpenAI directly when the service is not configured', async () => {
  isConfigured.mockReturnValue(false)
  viaOpenAI.mockResolvedValue('openai text')
  const out = await transcribeFile('/tmp/a.mp3')
  expect(out).toBe('openai text')
  expect(viaService).not.toHaveBeenCalled()
})
