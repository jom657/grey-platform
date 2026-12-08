const broadcasts: Array<{ runId: string; event: unknown }> = []
jest.mock('../run-broadcaster', () => ({
  broadcastRunEvent: (runId: string, event: unknown) => broadcasts.push({ runId, event }),
}))
jest.mock('@/lib/agents/security/sandbox', () => ({
  fillTemplate: (tpl: string, vars: Record<string, unknown>) =>
    tpl.replace(/\{\{(\w+)\}\}/g, (_m, k) => String(vars[k] ?? '')),
}))

import { parseSseFrames, executeClaudeCodeSkill, runSidecarPrompt } from '../sidecar'

function sseResponse(frames: object[]): Response {
  const body = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('')
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(body))
      c.close()
    },
  })
  return new Response(stream, { status: 200 })
}

const run = {
  id: 'run1',
  skill: { claudeCodeSkillName: 'gbp-post-writer', promptTemplate: 'Write for {{businessName}}' },
} as never

describe('parseSseFrames', () => {
  it('extracts complete frames and keeps the remainder', () => {
    const { frames, rest } = parseSseFrames('data: {"a":1}\n\ndata: {"b":2')
    expect(frames).toEqual([{ a: 1 }])
    expect(rest).toBe('data: {"b":2')
  })
})

describe('executeClaudeCodeSkill', () => {
  beforeEach(() => {
    broadcasts.length = 0
    process.env.CLAUDE_SIDECAR_URL = 'https://api.magnetos.io'
    process.env.CLAUDE_SIDECAR_TOKEN = 'tok'
  })

  it('returns the done result and broadcasts frames', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse([
        { type: 'started', runId: 'run1' },
        { type: 'result', subtype: 'success', result: 'POST' },
        { type: 'done', runId: 'run1', result: 'POST' },
      ]),
    ) as never
    const out = await executeClaudeCodeSkill(run, { businessName: 'Acme' })
    expect(out).toBe('POST')
    expect(broadcasts.length).toBe(3)
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)
    expect(body.prompt).toBe('Write for Acme')
    expect(body.skillName).toBe('gbp-post-writer')
  })

  it('throws on an error frame', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse([{ type: 'error', runId: 'run1', message: 'credit exhausted' }]),
    ) as never
    await expect(executeClaudeCodeSkill(run, {})).rejects.toThrow(/credit exhausted/)
  })

  it('throws when the sidecar is not configured', async () => {
    delete process.env.CLAUDE_SIDECAR_URL
    await expect(executeClaudeCodeSkill(run, {})).rejects.toThrow(/not configured/)
  })
})

const runWithCtx = {
  id: 'run1',
  clientAccount: { aiContext: 'Voice: warm and local.' },
  skill: { claudeCodeSkillName: 'gbp-post-writer', promptTemplate: 'Write for {{businessName}}' },
} as never

const runNoCtx = {
  id: 'run1',
  clientAccount: null,
  skill: { claudeCodeSkillName: 'gbp-post-writer', promptTemplate: 'Write for {{businessName}}' },
} as never

describe('executeClaudeCodeSkill client context', () => {
  beforeEach(() => {
    broadcasts.length = 0
    process.env.CLAUDE_SIDECAR_URL = 'https://api.magnetos.io'
    process.env.CLAUDE_SIDECAR_TOKEN = 'tok'
  })

  it('prepends aiContext when present', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse([{ type: 'done', runId: 'run1', result: 'ok' }]),
    ) as never
    await executeClaudeCodeSkill(runWithCtx, { businessName: 'Acme' })
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)
    expect(body.prompt).toContain('# Client context')
    expect(body.prompt).toContain('Voice: warm and local.')
    expect(body.prompt).toContain('Write for Acme')
  })

  it('omits the context block when aiContext is null', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse([{ type: 'done', runId: 'run1', result: 'ok' }]),
    ) as never
    await executeClaudeCodeSkill(runNoCtx, { businessName: 'Acme' })
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)
    expect(body.prompt).toBe('Write for Acme')
  })
})

const runWithBrain = {
  id: 'run1',
  clientAccount: {
    aiContext: 'FULL BLOB should not be used',
    brain: { version: 1, core: { voiceTone: 'Warm and local' }, extended: { competitors: 'SECRET' } },
  },
  automation: null,
  skill: { claudeCodeSkillName: 'gbp-post-writer', promptTemplate: 'Write for {{businessName}}' },
} as never

const runWithProfile = {
  id: 'run1',
  clientAccount: { aiContext: null, brain: { version: 1, core: {}, extended: { competitors: 'RoolPlumb' } } },
  automation: { contextProfile: { sections: ['competitors'] } },
  skill: { claudeCodeSkillName: 'gbp-post-writer', promptTemplate: 'Write for {{businessName}}' },
} as never

describe('executeClaudeCodeSkill selective brain injection', () => {
  beforeEach(() => {
    broadcasts.length = 0
    process.env.CLAUDE_SIDECAR_URL = 'https://api.magnetos.io'
    process.env.CLAUDE_SIDECAR_TOKEN = 'tok'
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse([{ type: 'done', runId: 'run1', result: 'ok' }]),
    ) as never
  })

  it('injects the whole Brain (all sections) by default, but never the legacy blob', async () => {
    await executeClaudeCodeSkill(runWithBrain, { businessName: 'Acme' })
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)
    expect(body.prompt).toContain('## Voice & tone')
    expect(body.prompt).toContain('Warm and local')
    expect(body.prompt).toContain('SECRET') // extended section included by default
    expect(body.prompt).not.toContain('FULL BLOB') // legacy aiContext never injected when brain has content
  })

  it("narrows to the automation's contextProfile sections", async () => {
    await executeClaudeCodeSkill(runWithProfile, { businessName: 'Acme' })
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)
    expect(body.prompt).toContain('## Competitors')
    expect(body.prompt).toContain('RoolPlumb')
  })
})

describe('runSidecarPrompt timeout', () => {
  beforeEach(() => {
    process.env.CLAUDE_SIDECAR_URL = 'https://api.magnetos.io'
    process.env.CLAUDE_SIDECAR_TOKEN = 'tok'
  })

  it('rejects with "Sidecar call timed out" when the stream outlasts timeoutMs', async () => {
    global.fetch = jest.fn(async (_u: unknown, init: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          init.signal?.addEventListener('abort', () => c.error(init.signal!.reason))
        },
      })
      return new Response(stream, { status: 200 })
    }) as never
    await expect(
      runSidecarPrompt({ runId: 'r', skillName: 's', prompt: 'p', timeoutMs: 20 }),
    ).rejects.toThrow('Sidecar call timed out')
  })

  it('leaves other errors unchanged and sets no signal without timeoutMs', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse([{ type: 'error', runId: 'r', message: 'credit exhausted' }]),
    ) as never
    await expect(runSidecarPrompt({ runId: 'r', skillName: 's', prompt: 'p' })).rejects.toThrow('credit exhausted')
    expect((global.fetch as jest.Mock).mock.calls[0][1].signal).toBeUndefined()
  })
})
