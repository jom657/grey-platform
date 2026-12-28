/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))
const readPlaybook = jest.fn()
jest.mock('@/lib/agencies/playbook', () => ({ readAgencyPlaybook: (id: string) => readPlaybook(id) }))

type Row = { id: string; agencyId: string; businessName: string; website: string | null; phone: string | null; address: string | null; serviceArea: string | null; status: string; brain: unknown }
const SECRET = 'SECRET-XYZ'
const brain = {
  version: 2,
  core: { businessSnapshot: 'Roofer in Austin', services: 'Roof repair', voiceTone: 'Friendly', dosDonts: 'No promises' },
  extended: { keyLinks: 'https://x.test' },
  marketing: {},
  serviceList: ['Roof repair', 'Gutters'],
  serviceAreas: ['Austin'],
  targetKeywords: [{ keyword: 'roofer austin' }],
  credentials: SECRET,
  legacy: `legacy ${SECRET}`,
}
const ROWS: Row[] = [
  { id: 'cM1', agencyId: 'agency_magnet', businessName: 'Alpha', website: 'https://a.test', phone: '1', address: 'a st', serviceArea: 'Austin', status: 'ACTIVE', brain },
  { id: 'cM2', agencyId: 'agency_magnet', businessName: 'Beta', website: null, phone: null, address: null, serviceArea: null, status: 'ACTIVE', brain: null },
  { id: 'cM3', agencyId: 'agency_magnet', businessName: 'Gone', website: null, phone: null, address: null, serviceArea: null, status: 'CANCELLED', brain },
  { id: 'cB1', agencyId: 'agB', businessName: 'Bravo', website: null, phone: null, address: null, serviceArea: null, status: 'ACTIVE', brain: { ...brain, serviceList: ['B-only'] } },
]
const calls: { fn: string; agencyId: string; args: { where?: Record<string, unknown>; take?: number } }[] = []
function matches(r: Row, where: Record<string, unknown> = {}) {
  return Object.entries(where).every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v)
}
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findMany: (args: { where?: Record<string, unknown>; take?: number }) => {
        calls.push({ fn: 'findMany', agencyId, args })
        return Promise.resolve(ROWS.filter((r) => r.agencyId === agencyId && matches(r, args.where)).sort((a, b) => a.businessName.localeCompare(b.businessName)))
      },
      findFirst: (args: { where?: Record<string, unknown> }) => {
        calls.push({ fn: 'findFirst', agencyId, args })
        return Promise.resolve(ROWS.find((r) => r.agencyId === agencyId && matches(r, args.where)) ?? null)
      },
    },
  }),
}))

import { registerAgentClientTools } from '../mcp/client-tools'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '../run-context'
import { AGENT_BRAIN_SECTIONS } from '../brain-profile'

type Result = { content: { text: string }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
function setup(agencyId: string, clientAccountId: string | null, agentKey: 'seo' | 'content' = 'seo') {
  const handlers: Record<string, Handler> = {}
  const ctx: RunContext = {
    token: { agencyId, clientAccountId, chatId: 'c', agentKey, access: 'AGENCY', exp: Date.now() + 60000 },
    agency: { id: agencyId, kind: agencyId === 'agency_magnet' ? 'HOUSE' : 'WHITE_LABEL', name: 'N' },
  }
  registerAgentClientTools({ tool: (n: string, _d: string, _s: unknown, h: Handler) => { handlers[n] = h } } as never, ctx)
  return handlers
}
const body = (r: Result) => JSON.parse(r.content[0].text)

beforeEach(() => {
  calls.length = 0
  readPlaybook.mockReset()
  readPlaybook.mockResolvedValue({ voice: 'Warm', rules: 'Be kind', updatedAt: 'x', updatedBy: 'u' })
})

describe('list_clients', () => {
  it('returns only active clients of the token agency', async () => {
    const r = body(await setup('agency_magnet', null).list_clients({}))
    expect(r.clients.map((c: { id: string }) => c.id)).toEqual(['cM1', 'cM2'])
    expect(r.clients[0]).toEqual({ id: 'cM1', businessName: 'Alpha', website: 'https://a.test', serviceArea: 'Austin', services: ['Roof repair', 'Gutters'] })
    expect(r.clients[1].services).toEqual([])
    expect(JSON.stringify(r)).not.toContain(SECRET)
    expect(calls.every((c) => c.agencyId === 'agency_magnet')).toBe(true)
    expect(calls[0].args.take).toBeLessThanOrEqual(200)
  })
  it('agency B sees only its own client', async () => {
    const r = body(await setup('agB', null).list_clients({}))
    expect(r.clients.map((c: { id: string }) => c.id)).toEqual(['cB1'])
  })
  it('a client-level token returns that client only', async () => {
    const r = body(await setup('agency_magnet', 'cM2').list_clients({}))
    expect(r.clients.map((c: { id: string }) => c.id)).toEqual(['cM2'])
  })
})

describe('get_client', () => {
  it("returns the agent's sections, playbook, context and missing", async () => {
    const r = body(await setup('agency_magnet', null, 'seo').get_client({ clientAccountId: 'cM1' }))
    expect(r.facts).toEqual({ businessName: 'Alpha', website: 'https://a.test', phone: '1', address: 'a st', serviceArea: 'Austin' })
    expect(r.brain.businessSnapshot).toBe('Roofer in Austin')
    expect(r.brain.services).toBe('Roof repair')
    expect(r.brain.serviceAreas).toEqual(['Austin'])
    expect(r.brain.targetKeywords).toEqual([{ keyword: 'roofer austin' }])
    expect(r.brain.voiceTone).toBeUndefined()
    expect(Object.keys(r.brain).every((k) => AGENT_BRAIN_SECTIONS.seo.includes(k))).toBe(true)
    expect(r.playbook.voice).toBe('Warm')
    expect(r.context).toContain('Alpha')
    expect(r.missing.map((m: { key: string }) => m.key)).toContain('priorityPages')
    expect(readPlaybook).toHaveBeenCalledWith('agency_magnet')
  })
  it('never returns credentials or legacy, even if listed for the agent', async () => {
    const mod = await import('../brain-profile')
    ;(mod.AGENT_BRAIN_SECTIONS as Record<string, readonly string[]>).seo = [...AGENT_BRAIN_SECTIONS.seo, 'credentials', 'legacy']
    try {
      const r = await setup('agency_magnet', null, 'seo').get_client({ clientAccountId: 'cM1' })
      expect(JSON.stringify(r)).not.toContain(SECRET)
      expect(body(r).brain.credentials).toBeUndefined()
    } finally {
      ;(mod.AGENT_BRAIN_SECTIONS as Record<string, readonly string[]>).seo = AGENT_BRAIN_SECTIONS.seo.filter((k) => k !== 'credentials' && k !== 'legacy')
    }
  })
  it('treats an unparseable stored brain as empty', async () => {
    ROWS.push({ ...ROWS[0], id: 'cM9', businessName: 'Zed', brain: { junk: SECRET } })
    const r = await setup('agency_magnet', null).get_client({ clientAccountId: 'cM9' })
    ROWS.pop()
    expect(body(r).brain).toEqual({})
    expect(JSON.stringify(r)).not.toContain(SECRET)
  })
  it("refuses agency B's client for an agency A token", async () => {
    const r = await setup('agency_magnet', null).get_client({ clientAccountId: 'cB1' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(calls.filter((c) => c.agencyId === 'agB')).toHaveLength(0)
    expect(readPlaybook).not.toHaveBeenCalled()
    expect(JSON.stringify(r)).not.toContain('Bravo')
  })
  it('a client-level token refuses a sibling client', async () => {
    const r = await setup('agency_magnet', 'cM2').get_client({ clientAccountId: 'cM1' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(calls).toHaveLength(0)
    expect(readPlaybook).not.toHaveBeenCalled()
  })
})
