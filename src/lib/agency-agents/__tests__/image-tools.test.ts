/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))

const CLIENTS = [
  { id: 'cA1', agencyId: 'agA' },
  { id: 'cB1', agencyId: 'agB' },
]
const created: Record<string, unknown>[] = []
let running: { id: string } | null = { id: 'msg1' }
let chatAccess = 'AGENCY'
const nameReads: object[] = []
/** Does this where-clause let a row of the chat through? */
const seesChat = (where: { chat?: { access?: string } }) => !where.chat?.access || where.chat.access === chatAccess
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: (a: { where: { id: string } }) => Promise.resolve(CLIENTS.find((r) => r.agencyId === agencyId && r.id === a.where.id) ?? null),
    },
    agentChatMessage: { findFirst: (a: { where: object }) => Promise.resolve(seesChat(a.where) ? running : null) },
    agentFile: {
      findMany: (a: { where: object }) => {
        nameReads.push(a.where)
        return Promise.resolve(seesChat(a.where) ? [{ name: 'taken.png' }] : [])
      },
      create: (a: { data: Record<string, unknown> }) => {
        created.push(a.data)
        return Promise.resolve(a.data)
      },
    },
  }),
}))

const generateImage = jest.fn()
jest.mock('@/lib/agents/image-gen', () => ({ generateImage: (...a: unknown[]) => generateImage(...a) }))
const resolveModel = jest.fn()
jest.mock('@/lib/agency-agents/images', () => ({
  ...jest.requireActual('@/lib/agency-agents/images'),
  resolveAgentImageModel: () => resolveModel(),
}))

// A fake monthly counter with the same atomic conditional reserve as the real helper.
const used: Record<string, number> = {}
const CAPS: Record<string, number | null> = { agA: null, agB: 100 } // agA is the house agency
type Level = 'AGENCY' | 'TEAM'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the level and time are asserted from the calls
const reserve = jest.fn(async (id: string, _access: Level, _now?: Date) => {
  const cap = CAPS[id]
  if (cap !== null && (used[id] ?? 0) >= cap) return false
  used[id] = (used[id] ?? 0) + 1
  return true
})
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- same
const release = jest.fn(async (id: string, _access: Level, _now?: Date) => {
  used[id] = Math.max(0, (used[id] ?? 0) - 1)
})
jest.mock('@/lib/agency-agents/usage', () => ({
  IMAGE_CAP_REACHED: "Your agency has used this month's images.",
  reserveAgentImage: (...a: Parameters<typeof reserve>) => reserve(...a),
  releaseAgentImage: (...a: Parameters<typeof release>) => release(...a),
}))

import sharp from 'sharp'
import { registerAgentImageTools, IMAGE_REFUSED, IMAGE_UNAVAILABLE } from '../mcp/image-tools'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '../run-context'
import { ImageProviderError } from '@/lib/agents/image-gen/types'

type Block = { type?: string; text?: string; resource?: { uri: string; mimeType: string; blob: string } }
type Result = { content: Block[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
let description = ''
function setup(agencyId: string, access: RunContext['token']['access'] = 'AGENCY') {
  let handler!: Handler
  const ctx: RunContext = {
    token: { agencyId, clientAccountId: null, chatId: 'chat1', agentKey: 'assistant', access, exp: Date.now() + 60000 },
    agency: { id: agencyId, kind: agencyId === 'agA' ? 'HOUSE' : 'WHITE_LABEL', name: 'N' },
  }
  registerAgentImageTools({ tool: (_n: string, d: string, _s: unknown, h: Handler) => { handler = h; description = d } } as never, ctx)
  return handler
}

let png: Buffer
beforeAll(async () => {
  png = await sharp({ create: { width: 8, height: 6, channels: 3, background: '#fff' } }).png().toBuffer()
})
beforeEach(() => {
  jest.clearAllMocks()
  created.length = 0
  for (const k of Object.keys(used)) delete used[k]
  running = { id: 'msg1' }
  nameReads.length = 0
  chatAccess = 'AGENCY'
  resolveModel.mockResolvedValue({ provider: 'OPENAI', model: 'gpt-image-1' })
  generateImage.mockImplementation(async () => ({ bytes: png, mimeType: 'image/png', modelUsed: 'm' }))
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

describe('generate_image', () => {
  it("agency B's token is refused agency A's client", async () => {
    const r = await setup('agB')({ clientAccountId: 'cA1', prompt: 'a roof' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(generateImage).not.toHaveBeenCalled()
    expect(reserve).not.toHaveBeenCalled()
  })

  it('cap reached refuses before generating', async () => {
    used.agB = 100
    const r = await setup('agB')({ clientAccountId: 'cB1', prompt: 'a roof' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toBe("Error: Your agency has used this month's images.")
    expect(generateImage).not.toHaveBeenCalled()
  })

  it('failed generation releases the reservation, with a fixed public text', async () => {
    generateImage.mockRejectedValue(new Error('upstream said: secret provider text'))
    const r = await setup('agB')({ clientAccountId: 'cB1', prompt: 'a roof' })
    expect(r.content[0].text).toBe(`Error: ${IMAGE_UNAVAILABLE}`)
    expect(release).toHaveBeenCalledTimes(1)
    expect(used.agB).toBe(0)
    expect(JSON.stringify(r)).not.toContain('secret provider text')
    expect(created).toHaveLength(0)
  })

  it.each(['AGENCY', 'TEAM'] as const)('a failed image of level %s is given back at that level, on the month it was reserved in', async (access) => {
    const at = new Date('2026-12-31T23:59:59Z')
    jest.useFakeTimers({ now: at, doNotFake: ['nextTick', 'setImmediate'] })
    try {
      generateImage.mockImplementation(async () => {
        jest.setSystemTime(new Date('2027-01-01T00:00:30Z'))
        throw new Error('down')
      })
      await setup('agB', access)({ clientAccountId: 'cB1', prompt: 'a roof' })
      expect(reserve.mock.calls).toEqual([['agB', access, at]])
      expect(release.mock.calls).toEqual([['agB', access, at]])
    } finally {
      jest.useRealTimers()
    }
  })

  it('a provider refusal gets the wording text; a 400 without a safety code does not', async () => {
    generateImage.mockRejectedValueOnce(new ImageProviderError('blocked', 400, 'moderation_blocked'))
    expect((await setup('agB')({ clientAccountId: 'cB1', prompt: 'x' })).content[0].text).toBe(`Error: ${IMAGE_REFUSED}`)
    generateImage.mockRejectedValueOnce(new ImageProviderError('bad size', 400, 'invalid_value'))
    expect((await setup('agB')({ clientAccountId: 'cB1', prompt: 'x' })).content[0].text).toBe(`Error: ${IMAGE_UNAVAILABLE}`)
    generateImage.mockRejectedValueOnce(new ImageProviderError('busy', 500, null))
    expect((await setup('agB')({ clientAccountId: 'cB1', prompt: 'x' })).content[0].text).toBe(`Error: ${IMAGE_UNAVAILABLE}`)
    expect(used.agB).toBe(0)
  })

  it('image stored on the running message and returned as a file block', async () => {
    const r = await setup('agB')({ clientAccountId: 'cB1', prompt: 'a roof', name: 'hero' })
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ chatId: 'chat1', messageId: 'msg1', name: 'hero.png', mimeType: 'image/png', size: png.length })
    expect(r.isError).toBeUndefined()
    expect(r.content[0].text).toBe(
      'Image saved as hero.png (8x6). Name it in propose_action or propose_deliverable; the runner saves it to ./in/hero.png.',
    )
    expect(r.content[1].type).toBe('resource')
    expect(r.content[1].resource?.uri).toBe('agent-file:///hero.png')
    expect(r.content[1].resource?.blob).toBe(png.toString('base64'))
    expect(used.agB).toBe(1)
  })

  it('the default name is image-<date>-<hex>', async () => {
    const r = await setup('agB')({ clientAccountId: 'cB1', prompt: 'a roof' })
    expect(created[0].name).toMatch(/^image-\d{8}-[0-9a-f]{4}\.png$/)
    expect(r.content[1].resource?.uri).toBe(`agent-file:///${created[0].name}`)
  })

  it('no running message still returns the file', async () => {
    running = null
    const r = await setup('agB')({ clientAccountId: 'cB1', prompt: 'a roof' })
    expect(created).toHaveLength(0)
    expect(r.content[1].type).toBe('resource')
  })

  it.each(['AGENCY', 'TEAM'] as const)('a run of level %s stores its image in its own chat, past the names already taken', async (access) => {
    chatAccess = access
    await setup('agB', access)({ clientAccountId: 'cB1', prompt: 'a roof', name: 'taken' })
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ messageId: 'msg1' })
    expect(created[0].name).not.toBe('taken.png')
    expect(nameReads).toEqual([{ chatId: 'chat1', chat: access === 'TEAM' ? {} : { access: 'AGENCY' }, messageId: 'msg1' }])
  })

  it('an AGENCY run never reads or writes a TEAM chat', async () => {
    chatAccess = 'TEAM'
    const r = await setup('agB')({ clientAccountId: 'cB1', prompt: 'a roof' })
    expect(created).toHaveLength(0)
    expect(r.content[1].type).toBe('resource')
  })

  it('no vendor name in description or errors', async () => {
    const h = setup('agB')
    generateImage.mockRejectedValueOnce(new ImageProviderError('OpenAI GPT blocked', 400, 'moderation_blocked'))
    const texts = [description, IMAGE_REFUSED, IMAGE_UNAVAILABLE, (await h({ clientAccountId: 'cB1', prompt: 'x' })).content[0].text ?? '']
    for (const t of texts) expect(t).not.toMatch(/OpenAI|GPT/i)
  })

  it('two agencies: the house agency at 500 images is allowed, the canary at 100 is refused', async () => {
    used.agA = 500
    used.agB = 100
    const house = await setup('agA')({ clientAccountId: 'cA1', prompt: 'a roof' })
    expect(house.isError).toBeUndefined()
    const canary = await setup('agB')({ clientAccountId: 'cB1', prompt: 'a roof' })
    expect(canary.isError).toBe(true)
    expect(generateImage).toHaveBeenCalledTimes(1)
  })
})
