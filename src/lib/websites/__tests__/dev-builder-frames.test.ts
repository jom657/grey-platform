/** @jest-environment node */
// The stand-in builder's answers, read by the same code that reads the real builder's.
import { inflateSync } from 'zlib'
import { condenseFrame } from '@/lib/agency-agents/chat-events'
import { sseFrame } from '@/lib/agency-agents/dev-runner-frames'
import { buildTranscript, errorText, mimeTypeFor, pickFiles } from '@/lib/agency-agents/run-shared'
import { createUsageAccumulator } from '@/lib/ai-usage/usage'
import { runWebsiteBuilder, type BuilderResult } from '@/lib/websites/builder-run'
import { parseBuilderRequest, planBuilderRun, type BuilderPlan, type StandInRequest } from '@/lib/websites/dev-builder-frames'
import { isWebsiteStage, WEBSITE_STAGES, type WebsiteStage } from '@/lib/websites/stages'

jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))

const realFetch = global.fetch
const env = { ...process.env }

beforeAll(() => {
  process.env.CLAUDE_SIDECAR_URL = 'http://127.0.0.1:8791'
  process.env.CLAUDE_SIDECAR_TOKEN = 'made-up'
  jest.spyOn(console, 'log').mockImplementation(() => {})
})
afterAll(() => {
  global.fetch = realFetch
  process.env = env
  jest.restoreAllMocks()
})

type Frame = { type: string; build?: unknown }
type Run = { plan: BuilderPlan; frames: Frame[]; result: BuilderResult | Error; request: StandInRequest; url: string }

const EARLIER = [
  { role: 'USER' as const, content: 'earlier' },
  { role: 'ASSISTANT' as const, content: 'ok' },
]

/** One build step through the platform's own client, with the stand-in's frames as the answer. */
async function run(message: string, before: WebsiteStage | null = null, resume = false): Promise<Run> {
  let plan!: BuilderPlan
  let request!: StandInRequest
  let url = ''
  global.fetch = jest.fn(async (target: RequestInfo | URL, init?: RequestInit) => {
    url = new URL(String(target)).pathname
    const parsed = parseBuilderRequest(JSON.parse(String(init?.body)))
    if ('error' in parsed) return new Response(parsed.error, { status: parsed.status })
    request = parsed
    plan = planBuilderRun(parsed, before)
    return new Response(plan.steps.map((s) => sseFrame(s.frame)).join(''))
  }) as typeof fetch
  const frames: Frame[] = []
  const result = await runWebsiteBuilder({
    runId: 'run1',
    buildId: 'build1',
    agencyId: 'agency1',
    clientAccountId: 'client1',
    user: { name: 'Sam Example', role: 'MEMBER' },
    client: { slug: 'acme-1', file: '# Acme Test Plumbing\n\n## Basics\n- Slug: acme-1\n' },
    // As run.ts builds it: its opening line, then the real transcript.
    prompt: `This is a website build for Acme Test Plumbing. The message is from Sam Example.\n\n${buildTranscript(EARLIER, message)}`,
    ...(resume ? { resume: { sessionId: 'standin-build1', prompt: message } } : {}),
    onFrame: (f) => frames.push(f as Frame),
  }).catch((e: Error) => e)
  return { plan, frames, result, request, url }
}

const events = (frames: Frame[]) => frames.map(condenseFrame).filter((e) => e !== null)
const texts = (frames: Frame[]) => events(frames).flatMap((e) => (e!.type === 'text' ? [e!.text] : []))
const statuses = (frames: Frame[]) => events(frames).flatMap((e) => (e!.type === 'status' ? [e!.text] : []))
const total = (plan: BuilderPlan) => plan.steps.reduce((ms, s) => ms + s.afterMs, 0)
const ok = (r: Run) => r.result as BuilderResult
const files = (r: Run) => ok(r).files.map((f) => ({ name: f.name, data: Buffer.from(f.base64, 'base64') }))

/** The picture's size, after checking it decodes to exactly that many pixels. */
function pngSize(data: Buffer): [number, number] {
  expect(data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  const [width, height] = [data.readUInt32BE(16), data.readUInt32BE(20)]
  const idat: Buffer[] = []
  for (let at = 8; at < data.length; at += 12 + data.readUInt32BE(at)) {
    if (data.toString('ascii', at + 4, at + 8) === 'IDAT') idat.push(data.subarray(at + 8, at + 8 + data.readUInt32BE(at)))
  }
  expect(inflateSync(Buffer.concat(idat))).toHaveLength(height * (width * 3 + 1))
  return [width, height]
}

describe('a normal step', () => {
  it('shows two status lines a second apart, two texts and a usage, then one picture and a stage', async () => {
    const r = await run('Build the site')
    expect(r.url).toBe('/platform/website')
    expect(statuses(r.frames)).toHaveLength(2)
    const [a, b] = r.plan.steps.flatMap((s, i) => (condenseFrame(s.frame)?.type === 'status' ? [i] : []))
    expect(r.plan.steps.slice(a + 1, b + 1).reduce((ms, s) => ms + s.afterMs, 0)).toBe(1000)
    expect(texts(r.frames)).toHaveLength(2)
    expect(ok(r).result).toBe(texts(r.frames).join('\n\n'))
    expect(ok(r).result).toContain('Sam Example')
    expect(ok(r).result).toContain('Acme Test Plumbing')
    expect(ok(r).sessionId).toBe('standin-build1')
    expect(files(r)).toHaveLength(1)
    expect(pickFiles(ok(r), []).keep.map((f) => mimeTypeFor(f.name))).toEqual(['image/png'])
    pngSize(files(r)[0].data)

    const usage = createUsageAccumulator()
    r.frames.forEach((f) => usage.add(f))
    expect(usage.total()).toMatchObject({ inputTokens: 1200, outputTokens: 300, cacheReadTokens: 4000, cacheWriteTokens: 500, costUsd: 0.01, numTurns: 3 })
  })

  it('counts some tokens when it is stopped before the result', async () => {
    const r = await run('Build the site')
    const usage = createUsageAccumulator()
    r.frames.filter((f) => f.type === 'assistant').forEach((f) => usage.add(f))
    expect(usage.total()!.outputTokens).toBeGreaterThan(0)
  })

  it('walks the stages from intake to complete, with a staging link from the homepage on', async () => {
    let before: WebsiteStage | null = null
    const seen: (string | null)[] = []
    const links: boolean[] = []
    for (let i = 0; i < WEBSITE_STAGES.length + 2; i++) {
      const r: Run = await run('next', before, i > 0)
      expect(isWebsiteStage(ok(r).stage)).toBe(true)
      expect(r.plan.stage).toBe(ok(r).stage)
      before = r.plan.stage
      seen.push(ok(r).stage)
      links.push(ok(r).stagingUrl === 'https://example.com/')
    }
    expect(seen).toEqual([...WEBSITE_STAGES, 'complete', 'complete'])
    expect(links).toEqual(seen.map((_s, i) => i >= WEBSITE_STAGES.indexOf('homepage')))
  })
})

describe('the other cases', () => {
  it('reads the new message from the transcript and from a resumed run alike', async () => {
    expect((await run('  Pictures ')).request.message).toBe('  Pictures ')
    expect(files(await run('  Pictures '))).toHaveLength(4)
    expect(files(await run('pictures', null, true))).toHaveLength(4)
    // Only the whole message picks a case.
    expect(files(await run('add pictures of the team'))).toHaveLength(1)
  })

  it('pictures: three sizes, one taller than a phone screen, and a text file', async () => {
    const r = await run('pictures')
    const saved = pickFiles(ok(r), [])
    expect(saved.notSaved).toEqual([])
    expect(saved.keep.map((f) => mimeTypeFor(f.name))).toEqual(['image/png', 'image/png', 'image/png', 'text/plain'])
    const sizes = files(r).slice(0, 3).map((f) => pngSize(f.data))
    expect(new Set(sizes.map(String)).size).toBe(3)
    expect(Math.max(...sizes.map(([, h]) => h))).toBeGreaterThan(900)
    expect(r.plan.stage).toBeNull()
  })

  it('long: about 60 lines in parts over ten seconds', async () => {
    const r = await run('long')
    expect(texts(r.frames).length).toBeGreaterThan(5)
    expect(ok(r).result.split('\n').filter((l) => l.trim())).toHaveLength(60)
    expect(total(r.plan)).toBe(10_000)
  })

  it('slow: a minute with a status line every five seconds', async () => {
    const r = await run('slow')
    expect(total(r.plan)).toBe(60_000)
    let at = 0
    const when: number[] = []
    for (const s of r.plan.steps) {
      at += s.afterMs
      if (condenseFrame(s.frame)?.type === 'status') when.push(at)
    }
    expect(when).toEqual(Array.from({ length: 12 }, (_, i) => i * 5000))
    expect(ok(r).result).toContain('Acme Test Plumbing')
  })

  it('bad: what it sends is all refused by the platform', async () => {
    const r = await run('bad', 'brief')
    const done = r.plan.steps[r.plan.steps.length - 1].frame as Frame
    expect(done.build).toEqual({ stage: 'party', stagingUrl: 'javascript:alert(1)' })
    expect(ok(r)).toMatchObject({ stage: null, stagingUrl: null })
    expect(files(r).map((f) => f.name)).toEqual(['../evil.png'])
    expect(pickFiles(ok(r), []).keep).toEqual([])
    expect(r.plan.stage).toBeNull()
  })

  it('fail: an error frame', async () => {
    const r = await run('fail')
    expect(r.result).toBeInstanceOf(Error)
    expect(errorText(r.result)).toBe('Something went wrong. Please try again.')
    expect(r.plan.stage).toBeNull()
  })
})

describe('parseBuilderRequest', () => {
  const body = {
    runId: 'r',
    buildId: 'b',
    agencyId: 'a',
    clientAccountId: 'c',
    access: 'TEAM',
    user: { name: 'Sam Example', role: 'ADMIN' },
    client: { slug: 's', file: '# Acme Test\n' },
    prompt: 'intro\n\nUser: hello',
  }

  it('reads who wrote what for which client', () => {
    expect(parseBuilderRequest(body)).toEqual({ runId: 'r', buildId: 'b', userName: 'Sam Example', clientName: 'Acme Test', message: 'hello' })
  })

  it.each([['AGENCY'], [undefined], ['team']])('refuses access %p with 403', (access) => {
    expect(parseBuilderRequest({ ...body, access })).toEqual({ status: 403, error: 'our team only' })
  })

  it.each([
    ['nothing', null],
    ['no build id', { ...body, buildId: undefined }],
    ['no user', { ...body, user: undefined }],
    ['no client file', { ...body, client: { slug: 's' } }],
    ['no prompt', { ...body, prompt: '' }],
    ['a resume without a prompt', { ...body, resume: { sessionId: 'x' } }],
  ])('refuses %s with 400', (_case, value) => {
    expect(parseBuilderRequest(value)).toEqual({ status: 400, error: 'invalid body' })
  })
})
