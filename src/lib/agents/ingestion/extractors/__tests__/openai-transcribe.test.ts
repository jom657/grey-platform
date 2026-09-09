const createMock = jest.fn()
const toFileMock = jest.fn(async (...a: unknown[]) => ({ buf: a[0], name: a[1] }))
const readFileMock = jest.fn()

jest.mock('openai', () => {
  const OpenAI = jest.fn().mockImplementation(() => ({
    audio: { transcriptions: { create: (...a: unknown[]) => createMock(...a) } },
  }))
  return { __esModule: true, default: OpenAI, toFile: (...a: unknown[]) => toFileMock(...a) }
})
jest.mock('fs/promises', () => ({
  readFile: (...a: unknown[]) => readFileMock(...a),
  unlink: jest.fn().mockResolvedValue(undefined),
  mkdir: jest.fn().mockResolvedValue(undefined),
}))

import { transcribeWithOpenAI } from '../openai-transcribe'

const OLD = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env = { ...OLD, OPENAI_API_KEY: 'sk-test' }
  readFileMock.mockResolvedValue(Buffer.from('small-audio'))
  createMock.mockResolvedValue('transcribed text')
})
afterAll(() => {
  process.env = OLD
})

it('sends a small file to whisper-1 and returns the text', async () => {
  const out = await transcribeWithOpenAI('/tmp/a.mp3')
  expect(out).toBe('transcribed text')
  expect(createMock).toHaveBeenCalledTimes(1)
  expect(createMock.mock.calls[0][0]).toMatchObject({ model: 'whisper-1', response_format: 'text' })
})

it('throws when OPENAI_API_KEY is missing', async () => {
  delete process.env.OPENAI_API_KEY
  await expect(transcribeWithOpenAI('/tmp/a.mp3')).rejects.toThrow('OPENAI_API_KEY')
})
