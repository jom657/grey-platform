const msgFindUnique = jest.fn()
const msgFindMany = jest.fn()
const msgUpdate = jest.fn()
const msgUpdateMany = jest.fn()
const chatUpdate = jest.fn()
const fileCreateMany = jest.fn()
const fileFindMany = jest.fn()
const deliverableUpdateMany = jest.fn()
const proposalUpdateMany = jest.fn()
jest.mock('@/lib/prisma', () => {
  const client = {
    agentChatMessage: {
      findUnique: (...a: unknown[]) => msgFindUnique(...a),
      findMany: (...a: unknown[]) => msgFindMany(...a),
      update: (...a: unknown[]) => msgUpdate(...a),
      updateMany: (...a: unknown[]) => msgUpdateMany(...a),
    },
    agentChat: { update: (...a: unknown[]) => chatUpdate(...a) },
    agentFile: {
      createMany: (...a: unknown[]) => fileCreateMany(...a),
      findMany: (...a: unknown[]) => fileFindMany(...a),
    },
    agentDeliverable: { updateMany: (...a: unknown[]) => deliverableUpdateMany(...a) },
    agentProposal: { updateMany: (...a: unknown[]) => proposalUpdateMany(...a) },
    // Interactive transactions get the same client; array ones run their operations.
    $transaction: (arg: unknown) => (typeof arg === 'function' ? arg(client) : Promise.all(arg as unknown[])),
  }
  return { __esModule: true, default: client }
})

const recordAgentRun = jest.fn()
const addAgentRunSeconds = jest.fn()
const releaseAgentRun = jest.fn()
const agentRunCapBlock = jest.fn()
jest.mock('@/lib/agency-agents/usage', () => ({
  CAP_REACHED_MESSAGE: "Your agency has used this month's agent runs.",
  recordAgentRun: (...a: unknown[]) => recordAgentRun(...a),
  releaseAgentRun: (...a: unknown[]) => releaseAgentRun(...a),
  addAgentRunSeconds: (...a: unknown[]) => addAgentRunSeconds(...a),
  agentRunCapBlock: (...a: unknown[]) => agentRunCapBlock(...a),
}))

const recordAiUsage = jest.fn()
jest.mock('@/lib/ai-usage/usage', () => ({
  ...jest.requireActual('@/lib/ai-usage/usage'),
  recordAiUsage: (...a: unknown[]) => recordAiUsage(...a),
}))

const broadcastRunEvent = jest.fn()
jest.mock('@/lib/agents/skills/run-broadcaster', () => ({
  broadcastRunEvent: (...a: unknown[]) => broadcastRunEvent(...a),
}))

const signAgentRunToken = jest.fn()
jest.mock('@/lib/agency-agents/run-token', () => ({
  signAgentRunToken: (...a: unknown[]) => signAgentRunToken(...a),
}))

import { RunRefusedError, type AgentRunResult, type runAgencyAgent } from '../sidecar-run'
import { buildTranscript, publicAgentError, runChatMessage } from '../chat-run'
import { abortRun } from '../run-registry'

type RunFn = typeof runAgencyAgent
type RunArgs = Parameters<RunFn>[0]

const STARTED = new Date('2026-12-09T10:00:00Z')
const ENDED = new Date('2026-12-09T10:01:30Z')

function message(over: Record<string, unknown> = {}, chatOver: Record<string, unknown> = {}) {
  return {
    id: 'm2',
    chatId: 'c1',
    role: 'ASSISTANT',
    status: 'QUEUED',
    createdAt: new Date('2026-12-09T09:59:59Z'),
    chat: {
      id: 'c1',
      agencyId: 'a1',
      clientAccountId: 'cl1',
      agentKey: 'assistant',
      access: 'AGENCY',
      sidecarSessionId: null,
      agency: { id: 'a1', kind: 'WHITE_LABEL', features: ['tool:agents'] },
      clientAccount: { businessName: 'Acme Plumbing' },
      ...chatOver,
    },
    ...over,
  }
}

const HISTORY = [
  { id: 'u0', role: 'USER', content: 'Earlier question', status: null },
  { id: 'm0', role: 'ASSISTANT', content: 'Earlier answer', status: 'DONE' },
  { id: 'u1', role: 'USER', content: 'What should we write next?', status: null },
]

function result(over: Partial<AgentRunResult> = {}): AgentRunResult {
  return {
    result: 'Here is the plan.',
    sessionId: 'sess-new',
    files: [
      { name: 'plan.md', size: 5, base64: Buffer.from('# Plan').toString('base64') },
      { name: 'grid.png', size: 3, base64: Buffer.from('png').toString('base64') },
      { name: '../x.md', size: 1, base64: Buffer.from('x').toString('base64') },
    ],
    skipped: [],
    largeFiles: [],
    ...over,
  }
}

function clock() {
  let n = 0
  return () => (n++ === 0 ? STARTED : ENDED)
}

/** Every argument passed to every prisma write, as one string. */
function writes(): string {
  return JSON.stringify([
    msgUpdate.mock.calls,
    msgUpdateMany.mock.calls,
    chatUpdate.mock.calls,
    fileCreateMany.mock.calls,
  ])
}

/** The last write that set a status (update or updateMany), in call order. */
function finalUpdate() {
  const all = [msgUpdate, msgUpdateMany].flatMap((m) => m.mock.calls.map((c, i) => ({ arg: c[0], order: m.mock.invocationCallOrder[i] })))
  const calls = all
    .filter((c) => (c.arg as { data: { status?: string } }).data.status)
    .sort((a, b) => a.order - b.order)
  return calls[calls.length - 1].arg as { where: { id: string; status?: string }; data: Record<string, unknown> }
}

beforeEach(() => {
  jest.resetAllMocks()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  msgFindUnique.mockResolvedValue(message())
  // Newest first, as the query asks.
  msgFindMany.mockResolvedValue([...HISTORY].reverse())
  msgUpdate.mockResolvedValue({})
  msgUpdateMany.mockResolvedValue({ count: 1 })
  chatUpdate.mockResolvedValue({})
  fileCreateMany.mockResolvedValue({ count: 2 })
  fileFindMany.mockResolvedValue([])
  deliverableUpdateMany.mockResolvedValue({ count: 1 })
  proposalUpdateMany.mockResolvedValue({ count: 0 })
  agentRunCapBlock.mockResolvedValue(null)
  signAgentRunToken.mockReturnValue('run-token')
  recordAgentRun.mockResolvedValue(undefined)
  releaseAgentRun.mockResolvedValue(undefined)
  addAgentRunSeconds.mockResolvedValue(undefined)
  recordAiUsage.mockResolvedValue(undefined)
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('runChatMessage', () => {
  it('runs a queued message to DONE and stores the session, files and links', async () => {
    const run = jest.fn(async (o: RunArgs) => {
      o.onFrame?.({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__agency-agents__get_client' }] } })
      o.onFrame?.({ type: 'assistant', message: { content: [{ type: 'text', text: 'Here is' }] } })
      return result()
    })
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })

    expect(run).toHaveBeenCalledTimes(1)
    const args = run.mock.calls[0][0]
    expect(args.runId).toBe('m2')
    expect(args.chatId).toBe('c1')
    expect(args.agencyId).toBe('a1')
    expect(args.agentKey).toBe('assistant')
    expect(args.runToken).toBe('run-token')
    expect(args.signal).toBeInstanceOf(AbortSignal)
    expect(args.resume).toBeUndefined()
    expect(args.prompt).toContain('The client for this chat is Acme Plumbing (clientAccountId cl1).')
    expect(args.prompt).toContain('User: Earlier question')
    expect(args.prompt).toContain('Agent: Earlier answer')
    expect(args.prompt.trimEnd().endsWith('User: What should we write next?')).toBe(true)

    // Marked RUNNING only while still QUEUED.
    expect(msgUpdateMany).toHaveBeenCalledWith({
      where: { id: 'm2', status: 'QUEUED' },
      data: { status: 'RUNNING', startedAt: STARTED, error: null },
    })
    expect(recordAgentRun).toHaveBeenCalledWith('a1', 0, STARTED)
    expect(releaseAgentRun).not.toHaveBeenCalled()
    expect(signAgentRunToken).toHaveBeenCalledWith(
      { agencyId: 'a1', clientAccountId: 'cl1', chatId: 'c1', agentKey: 'assistant', access: 'AGENCY' },
      { ttlSeconds: 1800 },
    )
    // Streamed text is saved while the run goes (at most every 2 s).
    expect(msgUpdate).toHaveBeenCalledWith({ where: { id: 'm2' }, data: { content: 'Here is' } })
    expect(addAgentRunSeconds).toHaveBeenCalledWith('a1', 90)

    const done = finalUpdate()
    expect(done.where).toEqual({ id: 'm2', status: 'RUNNING' })
    expect(done.data).toMatchObject({ status: 'DONE', content: 'Here is the plan.', finishedAt: ENDED })
    expect(done.data.toolEvents).toEqual(expect.arrayContaining(["Reading the client's Brain…"]))
    expect(chatUpdate).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { sidecarSessionId: 'sess-new' } })

    const files = (fileCreateMany.mock.calls[0][0] as { data: { name: string; mimeType: string; chatId: string; messageId: string; size: number }[] }).data
    expect(files.map((f) => [f.name, f.mimeType, f.chatId, f.messageId, f.size])).toEqual([
      ['plan.md', 'text/markdown', 'c1', 'm2', 6],
      ['grid.png', 'image/png', 'c1', 'm2', 3],
    ])
    expect(JSON.stringify(done.data.toolEvents)).toContain('../x.md')

    const link = { where: { chatId: 'c1', messageId: null, createdAt: { gte: STARTED } }, data: { messageId: 'm2' } }
    expect(deliverableUpdateMany).toHaveBeenCalledWith(link)
    expect(proposalUpdateMany).toHaveBeenCalledWith(link)

    const events = broadcastRunEvent.mock.calls.map((c) => c[1])
    expect(broadcastRunEvent.mock.calls.every((c) => c[0] === 'agent-chat:c1')).toBe(true)
    expect(events[0]).toEqual({ type: 'status', text: 'Starting…' })
    expect(events).toContainEqual({ type: 'status', text: "Reading the client's Brain…" })
    expect(events).toContainEqual({ type: 'text', text: 'Here is' })
    expect(events[events.length - 1]).toEqual({ type: 'done', messageId: 'm2' })
  })

  it('resumes the sidecar session with only the new text', async () => {
    msgFindUnique.mockResolvedValue(message({}, { sidecarSessionId: 's1' }))
    const run = jest.fn(async () => result({ files: [] }))
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    const args = (run.mock.calls[0] as unknown as [RunArgs])[0]
    expect(args.resume?.sessionId).toBe('s1')
    expect(args.resume?.prompt).toBe('What should we write next?')
    expect(args.prompt).toContain('User: Earlier question')
  })

  it('says so for an agency-level chat', async () => {
    msgFindUnique.mockResolvedValue(message({}, { clientAccountId: null, clientAccount: null }))
    const run = jest.fn(async () => result({ files: [] }))
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    const args = (run.mock.calls[0] as unknown as [RunArgs])[0]
    expect(args.prompt.startsWith('This is an agency-level chat: no client is chosen yet.')).toBe(true)
  })

  it('fails without running when the agent is off for the agency', async () => {
    msgFindUnique.mockResolvedValue(
      message({}, { agency: { id: 'a1', kind: 'WHITE_LABEL', features: [] } }),
    )
    const run = jest.fn()
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(run).not.toHaveBeenCalled()
    expect(recordAgentRun).not.toHaveBeenCalled()
    expect(finalUpdate().data).toMatchObject({ status: 'FAILED', error: 'AI agents are off for this agency.' })
    expect(broadcastRunEvent).toHaveBeenCalledWith('agent-chat:c1', {
      type: 'error',
      message: 'AI agents are off for this agency.',
    })
  })

  // What one run was started with: the sidecar call, its token and its usage event.
  async function started(chat: Record<string, unknown>) {
    msgFindUnique.mockResolvedValue(message({}, chat))
    const run = jest.fn(async (o: RunArgs) => {
      o.onFrame?.({ type: 'result', total_cost_usd: 0.1, num_turns: 1, usage: { input_tokens: 10, output_tokens: 5 } })
      return result({ files: [] })
    })
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(run).toHaveBeenCalledTimes(1)
    return { args: run.mock.calls[0][0], token: signAgentRunToken.mock.calls[0][0], usage: recordAiUsage.mock.calls[0][0] }
  }

  it.each(['seo', 'content', 'ads'])('an old "%s" chat runs as assistant', async (agentKey) => {
    const { args, token, usage } = await started({ agentKey })
    expect([args.agentKey, token.agentKey, usage.agentKey]).toEqual(['assistant', 'assistant', 'assistant'])
    // The chat keeps its old key.
    expect(writes()).not.toContain('agentKey')
  })

  it.each([
    ['AGENCY', 'WHITE_LABEL', 'stable'],
    ['AGENCY', 'HOUSE', 'stable'],
    ['TEAM', 'WHITE_LABEL', 'edge'],
    ['TEAM', 'HOUSE', 'edge'],
  ])("a %s chat of a %s agency runs at the chat's level, on %s", async (access, kind, channel) => {
    const { args, token } = await started({ access, agency: { id: 'a1', kind, features: ['tool:agents'] } })
    expect([args.access, token.access, args.channel]).toEqual([access, access, channel])
  })

  it('a TEAM chat runs when AI agents are off for the agency', async () => {
    const { args } = await started({ access: 'TEAM', agency: { id: 'a1', kind: 'WHITE_LABEL', features: [] } })
    expect(args.access).toBe('TEAM')
  })

  it("the prompt doesn't mention the level", async () => {
    for (const clientAccountId of ['cl1', null]) {
      const { args } = await started({ access: 'AGENCY', clientAccountId })
      expect(args.prompt).not.toMatch(/\bteam\b|access level/i)
      signAgentRunToken.mockClear()
      recordAiUsage.mockClear()
    }
  })

  it('fails without running when the agent is not runnable (Sonic)', async () => {
    msgFindUnique.mockResolvedValue(message({}, { agentKey: 'sonic' }))
    const run = jest.fn()
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(run).not.toHaveBeenCalled()
    expect(finalUpdate().data.status).toBe('FAILED')
  })

  it('fails with the cap message when the monthly cap is reached', async () => {
    agentRunCapBlock.mockResolvedValue("Your agency has used this month's agent runs.")
    const run = jest.fn()
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(run).not.toHaveBeenCalled()
    expect(finalUpdate().data).toMatchObject({
      status: 'FAILED',
      error: "Your agency has used this month's agent runs.",
    })
  })

  it('a TEAM run starts when the agency has used all its runs', async () => {
    agentRunCapBlock.mockResolvedValue("Your agency has used this month's agent runs.")
    await started({ access: 'TEAM' })
    expect(finalUpdate().data.status).toBe('DONE')
  })

  it('usage source is agent-chat-team for TEAM', async () => {
    expect((await started({ access: 'TEAM' })).usage).toMatchObject({ source: 'agent-chat-team', agencyId: 'a1', clientAccountId: 'cl1' })
  })

  it('fails a refused run only while it is still QUEUED', async () => {
    agentRunCapBlock.mockResolvedValue("Your agency has used this month's agent runs.")
    await runChatMessage('m2', { run: jest.fn() as unknown as RunFn, now: clock() })
    expect(finalUpdate().where).toEqual({ id: 'm2', status: 'QUEUED' })
    expect(msgUpdate).not.toHaveBeenCalled()
  })

  it('leaves a reply stopped meanwhile as STOPPED and broadcasts nothing when the run is refused', async () => {
    agentRunCapBlock.mockResolvedValue("Your agency has used this month's agent runs.")
    msgUpdateMany.mockResolvedValue({ count: 0 })
    const run = jest.fn()
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(run).not.toHaveBeenCalled()
    expect(msgUpdate).not.toHaveBeenCalled()
    expect(broadcastRunEvent).not.toHaveBeenCalled()
  })

  it('stores only a public message when the run throws', async () => {
    const run = jest.fn(async () => {
      throw new Error('/app/secret stderr')
    })
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(finalUpdate().data).toMatchObject({ status: 'FAILED', error: 'Something went wrong. Please try again.' })
    expect(writes()).not.toContain('/app/secret')
    expect(JSON.stringify(broadcastRunEvent.mock.calls)).not.toContain('/app/secret')
    expect(addAgentRunSeconds).not.toHaveBeenCalled()
  })

  describe("giving the run back to the agency's count", () => {
    async function failsWith(err: Error, chat: Record<string, unknown> = {}) {
      msgFindUnique.mockResolvedValue(message({}, chat))
      const run = jest.fn(async () => {
        throw err
      })
      await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
      expect(run).toHaveBeenCalledTimes(1)
      return finalUpdate().data
    }

    it.each([
      ['no skills version has the agent', new RunRefusedError('agent not available'), "This agent isn't available yet."],
      ['no skills version has the agent, in the stream', new Error('agent not available'), "This agent isn't available yet."],
      ['another 400', new RunRefusedError('Sidecar responded 400 Bad Request'), 'Something went wrong. Please try again.'],
      ['the rate limit', new RunRefusedError('The Claude Code sidecar is busy (rate limit)'), 'Something went wrong. Please try again.'],
      ['the workbench is busy', new Error('agent workbench busy'), 'The agent is busy right now. Please try again in a minute.'],
      ['no free slot', new Error('no free slot'), 'The agent is busy right now. Please try again in a minute.'],
      ['already running', new Error('chat already running'), 'This chat is already running.'],
      ['not configured', new Error('Claude Code sidecar not configured (set CLAUDE_SIDECAR_URL and CLAUDE_SIDECAR_TOKEN)'), "The agent runner isn't available right now. Please try again later."],
    ])('%s: refused before it started, so given back once, in the month it was counted', async (_why, err, text) => {
      expect(await failsWith(err)).toMatchObject({ status: 'FAILED', error: text })
      expect(releaseAgentRun.mock.calls).toEqual([['a1', STARTED]])
    })

    it.each(['boom', 'Sidecar call timed out', 'Sidecar stream ended without a result'])('"%s": it started, so it stays counted', async (text) => {
      await failsWith(new Error(text))
      expect(recordAgentRun).toHaveBeenCalledTimes(1)
      expect(releaseAgentRun).not.toHaveBeenCalled()
    })

    it('a refused TEAM run changes no count', async () => {
      await failsWith(new RunRefusedError('agent not available'), { access: 'TEAM' })
      expect(recordAgentRun).not.toHaveBeenCalled()
      expect(releaseAgentRun).not.toHaveBeenCalled()
    })

    it('a run that could not be counted is not given back', async () => {
      recordAgentRun.mockRejectedValue(new Error('agent workbench busy'))
      const run = jest.fn()
      await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
      expect(run).not.toHaveBeenCalled()
      expect(releaseAgentRun).not.toHaveBeenCalled()
    })

    it('the reply still fails with its text when giving back fails', async () => {
      releaseAgentRun.mockRejectedValue(new Error('db down'))
      expect(await failsWith(new Error('agent workbench busy'))).toMatchObject({ status: 'FAILED' })
    })
  })

  it('stores STOPPED when the user stops the run', async () => {
    const run = jest.fn(async (o: RunArgs) => {
      expect(abortRun('m2')).toBe(true)
      expect(o.signal?.aborted).toBe(true)
      throw new Error('Sidecar call cancelled')
    })
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(finalUpdate().data).toMatchObject({ status: 'STOPPED', error: 'Stopped.' })
    expect(broadcastRunEvent).toHaveBeenCalledWith('agent-chat:c1', { type: 'error', message: 'Stopped.' })
    // Unregistered afterwards.
    expect(abortRun('m2')).toBe(false)
  })

  it('saves no DONE, session, files or links when the reply was stopped meanwhile', async () => {
    // Claimed (QUEUED -> RUNNING), then a Stop marked it STOPPED before the run's DONE write.
    msgUpdateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    const run = jest.fn(async () => result())
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(msgUpdateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: 'm2', status: 'RUNNING' }, data: expect.objectContaining({ status: 'DONE' }) }),
    )
    expect(chatUpdate).not.toHaveBeenCalled()
    expect(fileCreateMany).not.toHaveBeenCalled()
    expect(deliverableUpdateMany).not.toHaveBeenCalled()
    expect(proposalUpdateMany).not.toHaveBeenCalled()
    expect(addAgentRunSeconds).not.toHaveBeenCalled()
    expect(broadcastRunEvent.mock.calls.map((c) => (c[1] as { type: string }).type)).not.toContain('done')
    expect(abortRun('m2')).toBe(false)
  })

  it('sends no second error when the reply was already ended elsewhere', async () => {
    msgUpdateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    const run = jest.fn(async () => {
      throw new Error('boom')
    })
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(finalUpdate()).toMatchObject({ where: { id: 'm2', status: 'RUNNING' }, data: { status: 'FAILED' } })
    expect(broadcastRunEvent.mock.calls.map((c) => (c[1] as { type: string }).type)).not.toContain('error')
  })

  it('skips a message that is not QUEUED', async () => {
    msgFindUnique.mockResolvedValue(message({ status: 'DONE' }))
    const run = jest.fn()
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(run).not.toHaveBeenCalled()
    expect(msgUpdate).not.toHaveBeenCalled()
    expect(msgUpdateMany).not.toHaveBeenCalled()
  })

  it('skips when another worker took the message first', async () => {
    msgUpdateMany.mockResolvedValue({ count: 0 })
    const run = jest.fn()
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(run).not.toHaveBeenCalled()
    expect(recordAgentRun).not.toHaveBeenCalled()
  })

  it('skips a missing message', async () => {
    msgFindUnique.mockResolvedValue(null)
    const run = jest.fn()
    await runChatMessage('nope', { run: run as unknown as RunFn, now: clock() })
    expect(run).not.toHaveBeenCalled()
  })

  it('cuts a very long reply', async () => {
    const run = jest.fn(async () => result({ result: 'a'.repeat(150_000), files: [] }))
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    const content = finalUpdate().data.content as string
    expect(content.length).toBeLessThan(100_100)
    expect(content.startsWith('a'.repeat(100_000))).toBe(true)
    expect(content.endsWith('\n\n[Reply shortened]')).toBe(true)
  })

  it('keeps file limits: 5 MB each, 10 MB per run, 20 files', async () => {
    const mb = (n: number) => Buffer.alloc(n * 1024 * 1024, 1).toString('base64')
    const small = Array.from({ length: 22 }, (_, i) => ({ name: `f${i}.txt`, size: 1, base64: 'eA==' }))
    const run = jest.fn(async () =>
      result({
        files: [
          { name: 'big.bin', size: 6 * 1024 * 1024, base64: mb(6) },
          { name: 'a.csv', size: 4 * 1024 * 1024, base64: mb(4) },
          { name: 'b.json', size: 4 * 1024 * 1024, base64: mb(4) },
          { name: 'c.webp', size: 4 * 1024 * 1024, base64: mb(4) },
          ...small,
        ],
        skipped: [{ name: 'key.txt', reason: 'contains a secret' }],
      }),
    )
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    const stored = (fileCreateMany.mock.calls[0][0] as { data: { name: string; mimeType: string }[] }).data
    const names = stored.map((f) => f.name)
    expect(names).not.toContain('big.bin')
    expect(names).toContain('a.csv')
    expect(names).toContain('b.json')
    expect(names).not.toContain('c.webp')
    expect(stored).toHaveLength(20)
    expect(stored.find((f) => f.name === 'a.csv')?.mimeType).toBe('text/csv')
    expect(stored.find((f) => f.name === 'b.json')?.mimeType).toBe('application/json')
    const events = JSON.stringify(finalUpdate().data.toolEvents)
    expect(events).toContain('big.bin')
    expect(events).toContain('c.webp')
    expect(events).toContain('key.txt')
  })
})

describe('run files on DONE', () => {
  it('largeFiles stored on DONE', async () => {
    const large = [{ name: 'site-audit.zip', size: 40_000_000, sha256: 'c'.repeat(64) }]
    const run = jest.fn(async () => result({ files: [], largeFiles: large }))
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    const done = finalUpdate()
    expect(done.data.status).toBe('DONE')
    expect(done.data.largeFiles).toEqual(large)
  })

  it('out file already stored is not stored twice', async () => {
    // generate_image stored image-1.png on the running message at tool time.
    fileFindMany.mockResolvedValue([{ name: 'image-1.png', size: 3 }])
    const run = jest.fn(async () =>
      result({
        files: [
          { name: 'image-1.png', size: 3, base64: Buffer.from('png').toString('base64') },
          { name: 'plan.md', size: 6, base64: Buffer.from('# Plan').toString('base64') },
        ],
      }),
    )
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(fileFindMany).toHaveBeenCalledWith({ where: { chatId: 'c1', messageId: 'm2' }, select: { name: true, size: true } })
    const stored = (fileCreateMany.mock.calls[0][0] as { data: { name: string }[] }).data
    expect(stored.map((f) => f.name)).toEqual(['plan.md'])
    expect(JSON.stringify(finalUpdate().data.toolEvents)).not.toContain('image-1.png')
  })

  it('files stored at tool time count toward the 20-file and 10 MB limits', async () => {
    fileFindMany.mockResolvedValue([
      ...Array.from({ length: 19 }, (_, i) => ({ name: `image-${i}.png`, size: 10 })),
    ])
    const run = jest.fn(async () =>
      result({
        files: [
          { name: 'a.md', size: 1, base64: 'eA==' },
          { name: 'b.md', size: 1, base64: 'eA==' },
        ],
      }),
    )
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect((fileCreateMany.mock.calls[0][0] as { data: { name: string }[] }).data.map((f) => f.name)).toEqual(['a.md'])
    expect(JSON.stringify(finalUpdate().data.toolEvents)).toContain('b.md (over 20 files)')

    jest.clearAllMocks()
    msgFindUnique.mockResolvedValue(message())
    msgFindMany.mockResolvedValue([...HISTORY].reverse())
    msgUpdateMany.mockResolvedValue({ count: 1 })
    fileFindMany.mockResolvedValue([{ name: 'big.png', size: 8 * 1024 * 1024 }])
    const run2 = jest.fn(async () =>
      result({ files: [{ name: 'c.csv', size: 3 * 1024 * 1024, base64: Buffer.alloc(3 * 1024 * 1024, 1).toString('base64') }] }),
    )
    await runChatMessage('m2', { run: run2 as unknown as RunFn, now: clock() })
    expect(fileCreateMany).not.toHaveBeenCalled()
    expect(JSON.stringify(finalUpdate().data.toolEvents)).toContain('c.csv (over 10 MB in total)')
  })
})

describe('publicAgentError', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  it.each([
    // Before the stream: sidecarRefusal's text for a 409. In the stream: the sidecar's own words.
    ['This chat is already running', 'This chat is already running.'],
    ['chat already running', 'This chat is already running.'],
    ['agent workbench busy', 'The agent is busy right now. Please try again in a minute.'],
    ['Agent workbench busy', 'The agent is busy right now. Please try again in a minute.'],
    // Its src/agent/slots.ts, after waiting in line too long.
    ['no free slot', 'The agent is busy right now. Please try again in a minute.'],
    ['agent not available', "This agent isn't available yet."],
    ['Sidecar responded 400 Bad Request', 'Something went wrong. Please try again.'],
    ["The agent runner isn't configured", "The agent runner isn't available right now. Please try again later."],
    ['Agent MCP URL not configured', "The agent runner isn't available right now. Please try again later."],
    [
      'Claude Code sidecar not configured (set CLAUDE_SIDECAR_URL and CLAUDE_SIDECAR_TOKEN)',
      "The agent runner isn't available right now. Please try again later.",
    ],
    ['Sidecar call timed out', 'The agent took too long and was stopped.'],
    ['Sidecar call cancelled', 'Stopped.'],
    ['/app/secret stderr', 'Something went wrong. Please try again.'],
  ])('maps %s', (raw, expected) => {
    expect(publicAgentError(new Error(raw))).toBe(expected)
  })

  it('logs the raw error and handles non-errors', () => {
    expect(publicAgentError('boom')).toBe('Something went wrong. Please try again.')
    expect(console.error).toHaveBeenCalled()
  })
})

describe('buildTranscript', () => {
  it('ends with the new text and labels each side', () => {
    const t = buildTranscript(
      [
        { role: 'USER', content: 'Hi' },
        { role: 'ASSISTANT', content: 'Hello' },
      ],
      'Next',
    )
    expect(t).toBe('User: Hi\n\nAgent: Hello\n\nUser: Next')
  })

  it('keeps at most the last 12 earlier messages', () => {
    const msgs = Array.from({ length: 20 }, (_, i) => ({
      role: (i % 2 === 0 ? 'USER' : 'ASSISTANT') as 'USER' | 'ASSISTANT',
      content: `m${i}`,
    }))
    const t = buildTranscript(msgs, 'new')
    expect(t).not.toContain('m7\n')
    expect(t).toContain('m8')
    expect(t).toContain('m19')
    expect(t.split('\n\n')).toHaveLength(13)
  })

  it('keeps under 16,000 characters, dropping the oldest first', () => {
    const msgs = Array.from({ length: 6 }, (_, i) => ({
      role: 'USER' as const,
      content: `${i}`.repeat(5_000),
    }))
    const t = buildTranscript(msgs, 'new')
    expect(t.length).toBeLessThanOrEqual(16_000)
    expect(t).toContain('5'.repeat(5_000))
    expect(t).toContain('3'.repeat(5_000))
    expect(t).not.toContain('2'.repeat(5_000))
    expect(t.endsWith('User: new')).toBe(true)
  })
})

describe('run registry', () => {
  // Imported here so the slot tests share the module the runner uses.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const registry = require('../run-registry') as typeof import('../run-registry')

  it('aborts a registered run once, then forgets it', () => {
    const c = registry.registerRun('r1')
    expect(registry.abortRun('r1')).toBe(true)
    expect(c.signal.aborted).toBe(true)
    registry.unregisterRun('r1')
    expect(registry.abortRun('r1')).toBe(false)
  })

  describe('run places', () => {
    const saved = process.env.AGENT_MAX_CONCURRENT
    afterEach(() => {
      if (saved === undefined) delete process.env.AGENT_MAX_CONCURRENT
      else process.env.AGENT_MAX_CONCURRENT = saved
    })
    const agencyRun = (agencyId: string) => ({ agencyId, access: 'AGENCY' as const })
    const teamRun = (agencyId: string) => ({ agencyId, access: 'TEAM' as const })

    it.each([
      [undefined, 2, 1],
      ['junk', 2, 1],
      ['0', 2, 1],
      ['1', 1, 1],
      ['2', 2, 1],
      ['4', 4, 3],
    ])('AGENT_MAX_CONCURRENT=%s gives %i places, at most %i for team runs', (value, max, team) => {
      if (value === undefined) delete process.env.AGENT_MAX_CONCURRENT
      else process.env.AGENT_MAX_CONCURRENT = value
      expect([registry.maxConcurrentRuns(), registry.teamRunMax()]).toEqual([max, team])
    })

    it('one AGENCY run per agency, house included', () => {
      process.env.AGENT_MAX_CONCURRENT = '4'
      for (const id of ['a', 'house']) {
        expect(registry.acquireRunSlot(agencyRun(id))).toBe(true)
        expect(registry.acquireRunSlot(agencyRun(id))).toBe(false)
      }
      registry.releaseRunSlot(agencyRun('a'))
      expect(registry.acquireRunSlot(agencyRun('house'))).toBe(false)
      expect(registry.acquireRunSlot(agencyRun('a'))).toBe(true)
      registry.releaseRunSlot(agencyRun('a'))
      registry.releaseRunSlot(agencyRun('house'))
    })

    it('with 2 places, a second TEAM run waits, and an agency run starts', () => {
      process.env.AGENT_MAX_CONCURRENT = '2'
      expect(registry.acquireRunSlot(teamRun('a'))).toBe(true)
      // Counted over all agencies together.
      expect(registry.acquireRunSlot(teamRun('b'))).toBe(false)
      expect(registry.acquireRunSlot(agencyRun('b'))).toBe(true)
      registry.releaseRunSlot(teamRun('a'))
      expect(registry.acquireRunSlot(teamRun('b'))).toBe(true)
      registry.releaseRunSlot(teamRun('b'))
      registry.releaseRunSlot(agencyRun('b'))
    })

    it('a TEAM and an AGENCY run for the same agency can run together', () => {
      process.env.AGENT_MAX_CONCURRENT = '2'
      expect(registry.acquireRunSlot(agencyRun('a'))).toBe(true)
      expect(registry.acquireRunSlot(teamRun('a'))).toBe(true)
      // Freeing one level's place leaves the other's taken.
      registry.releaseRunSlot(teamRun('a'))
      expect(registry.acquireRunSlot(agencyRun('a'))).toBe(false)
      expect(registry.acquireRunSlot(teamRun('a'))).toBe(true)
      registry.releaseRunSlot(agencyRun('a'))
      expect(registry.acquireRunSlot(teamRun('a'))).toBe(false)
      registry.releaseRunSlot(teamRun('a'))
    })
  })
})

describe('runChatMessage usage', () => {
  const resultFrame = (input: number, output: number, cost: number, turns: number) => ({
    type: 'result',
    total_cost_usd: cost,
    num_turns: turns,
    duration_ms: 1000,
    usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 },
  })

  it('sums two result frames into the DONE update and records one event', async () => {
    const run = jest.fn(async (o: RunArgs) => {
      o.onFrame?.(resultFrame(100, 50, 0.1, 2))
      o.onFrame?.(resultFrame(200, 25, 0.2, 3))
      return result({ files: [] })
    })
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    const done = finalUpdate()
    expect(done.data).toMatchObject({
      status: 'DONE',
      inputTokens: 300,
      outputTokens: 75,
      cacheReadTokens: 20,
      cacheWriteTokens: 10,
      numTurns: 5,
    })
    expect(done.data.costUsd).toBeCloseTo(0.3)
    expect(recordAiUsage).toHaveBeenCalledTimes(1)
    const [ctx, usage] = recordAiUsage.mock.calls[0]
    expect(ctx).toEqual({ source: 'agent-chat', agencyId: 'a1', clientAccountId: 'cl1', agentKey: 'assistant', chatMessageId: 'm2' })
    expect(usage).toMatchObject({ inputTokens: 300, outputTokens: 75 })
  })

  it('stores usage on a stopped run and records the event', async () => {
    const run = jest.fn(async (o: RunArgs) => {
      o.onFrame?.(resultFrame(100, 50, 0.1, 2))
      expect(abortRun('m2')).toBe(true)
      throw new Error('Sidecar call cancelled')
    })
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(finalUpdate().data).toMatchObject({ status: 'STOPPED', inputTokens: 100, outputTokens: 50, numTurns: 2 })
    expect(recordAiUsage).toHaveBeenCalledTimes(1)
  })

  it('records the event even when the DONE update matched no rows', async () => {
    msgUpdateMany.mockResolvedValueOnce({ count: 1 }) // claim
    msgUpdateMany.mockResolvedValue({ count: 0 })
    const run = jest.fn(async (o: RunArgs) => {
      o.onFrame?.(resultFrame(100, 50, 0.1, 2))
      return result({ files: [] })
    })
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    expect(recordAiUsage).toHaveBeenCalledTimes(1)
  })

  it('leaves the usage columns alone and records nothing without a result frame', async () => {
    const run = jest.fn(async () => result({ files: [] }))
    await runChatMessage('m2', { run: run as unknown as RunFn, now: clock() })
    const done = finalUpdate()
    expect(done.data).not.toHaveProperty('inputTokens')
    expect(done.data).not.toHaveProperty('costUsd')
    expect(recordAiUsage).not.toHaveBeenCalled()
  })
})
