/**
 * @jest-environment node
 */
const findRun = jest.fn()
const updateRun = jest.fn().mockResolvedValue({})
const chat = jest.fn()
const runSidecarPrompt = jest.fn()

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { skillRun: { findUniqueOrThrow: (...a: unknown[]) => findRun(...a), update: (...a: unknown[]) => updateRun(...a) } },
}))
jest.mock('@/lib/agents/providers', () => ({ getProvider: jest.fn().mockResolvedValue({ chat: (...a: unknown[]) => chat(...a) }) }))
jest.mock('@/lib/agents/system-defaults', () => ({ getSystemDefaultLLM: jest.fn().mockResolvedValue({ provider: 'OPENROUTER', model: 'anthropic/claude-sonnet-4' }) }))
jest.mock('@/lib/agents/skills/sidecar', () => ({ runSidecarPrompt: (...a: unknown[]) => runSidecarPrompt(...a) }))
jest.mock('@/lib/agents/ingestion/extractors/url', () => ({ extractUrl: jest.fn(), extractTxt: jest.fn() }))
jest.mock('@/lib/agents/ingestion/extractors/pdf', () => ({ extractPdf: jest.fn() }))
jest.mock('@/lib/agents/ingestion/extractors/docx', () => ({ extractDocx: jest.fn() }))
jest.mock('@/lib/agents/ingestion/extractors/xlsx', () => ({ extractXlsx: jest.fn() }))
jest.mock('@/lib/agents/ingestion/extractors/video', () => ({ extractAudio: jest.fn(), extractVideo: jest.fn() }))

import { executeSkill } from '@/lib/agents/skills/executor'

const promptRun = {
  id: 'run1',
  input: { clientName: 'Acme' },
  skill: { id: 's1', name: 'monthly_highlights', skillType: 'PROMPT_ONLY', promptTemplate: 'Write highlights for {{clientName}}', inputSchema: [] },
  agent: null,
  clientAccount: null,
  automation: null,
}

beforeEach(() => {
  jest.clearAllMocks()
  findRun.mockResolvedValue(promptRun)
})

it('viaSidecar: a PROMPT_ONLY skill runs one claude -p on the sidecar, not the provider API', async () => {
  runSidecarPrompt.mockResolvedValue('  ## Highlights  ')
  const out = await executeSkill('run1', { forceSystemDefault: true, viaSidecar: true })
  expect(out).toMatchObject({ success: true, result: '## Highlights' })
  const call = runSidecarPrompt.mock.calls[0][0]
  expect(call.runId).toBe('run1')
  expect(call.skillName).toBe('monthly_highlights')
  expect(call.prompt).toContain('Write highlights for Acme')
  expect(call.prompt).toMatch(/Return only the requested output/)
  expect(chat).not.toHaveBeenCalled()
})

it('viaSidecar: a sidecar failure fails the run, with no API fallback', async () => {
  runSidecarPrompt.mockRejectedValue(new Error('usage cap'))
  const out = await executeSkill('run1', { viaSidecar: true })
  expect(out).toMatchObject({ success: false, error: 'usage cap' })
  expect(chat).not.toHaveBeenCalled()
})

it('without viaSidecar (agent chat, Test Run), PROMPT_ONLY still runs on the sidecar, never the provider API', async () => {
  runSidecarPrompt.mockResolvedValue('ok')
  const out = await executeSkill('run1', {})
  expect(out).toMatchObject({ success: true, result: 'ok' })
  expect(runSidecarPrompt).toHaveBeenCalledTimes(1)
  expect(chat).not.toHaveBeenCalled()
})

it('a PROMPT_ONLY skill passes the run\'s client to the sidecar call for usage attribution', async () => {
  runSidecarPrompt.mockResolvedValue('ok')
  findRun.mockResolvedValue({ ...promptRun, clientAccountId: 'client1' })
  await executeSkill('run1', {})
  expect(runSidecarPrompt.mock.calls[0][0].usage).toEqual({ clientAccountId: 'client1' })
  runSidecarPrompt.mockClear()
  findRun.mockResolvedValue({ ...promptRun, clientAccountId: null })
  await executeSkill('run1', {})
  expect(runSidecarPrompt.mock.calls[0][0].usage).toEqual({ clientAccountId: undefined })
})
