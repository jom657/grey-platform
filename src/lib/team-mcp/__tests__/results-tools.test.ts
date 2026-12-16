/**
 * @jest-environment node
 */
const agencyFindUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: { agency: { findUnique: (...a: unknown[]) => agencyFindUnique(...a) } } }))
const CLIENTS: Record<string, string> = { cA1: 'A', cB1: 'B' }
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: { findFirst: async (q: { where: { id: string } }) => (CLIENTS[q.where.id] === agencyId ? { id: q.where.id } : null) },
  }),
}))

import { z } from 'zod'
import type { RunContext } from '@/lib/agency-agents/run-context'

type Reg = { name: string; description: string; shape: Record<string, z.ZodTypeAny> }
const NAMES = ['ads_report', 'ga4_report', 'gbp_read', 'get_client_analytics', 'get_rankings', 'gsc_query', 'list_past_work']
const inner = jest.fn()
let innerResult: { content: { type: string; text: string }[]; isError?: boolean } | null = null

// A fake register function: each tool has the borrowed shape (clientAccountId, exportCsv, one extra)
// and records the context and arguments it is called with.
function fake(names: string[]) {
  return (server: { tool: (...a: unknown[]) => void }, ctx: RunContext) => {
    for (const name of names) {
      server.tool(
        name,
        `Desc of ${name}, or exportCsv for up to 10 rows saved to ./in/ as CSV.`,
        { clientAccountId: z.string(), window: z.string().default('30d'), exportCsv: z.boolean().optional() },
        async (args: Record<string, unknown>) => {
          inner(name, ctx, args)
          if (innerResult) return innerResult
          return { content: [{ type: 'text', text: 'Ask again with a smaller limit, or with exportCsv for the full list.' }] }
        },
      )
    }
  }
}
jest.mock('@/lib/agency-agents/mcp/data-tools', () => ({
  registerAgentDataTools: (s: never, c: never) => fake(['get_client_analytics', 'get_rankings', 'list_tasks', 'list_past_work'])(s, c),
}))
jest.mock('@/lib/agency-agents/mcp/google-tools', () => ({
  registerAgentGoogleTools: (s: never, c: never) => fake(['gbp_read', 'gsc_query', 'ga4_report'])(s, c),
}))
jest.mock('@/lib/agency-agents/mcp/ads-tools', () => ({
  registerAgentAdsTools: (s: never, c: never) => fake(['ads_report'])(s, c),
}))

import { registerTeamResultsTools } from '../results-tools'
import { TEAM_CLIENT_REFUSAL, TEAM_AGENCY_REFUSAL, type TeamContext } from '../context'
import { logCategoryOf } from '../log-category'

const tctx: TeamContext = { key: { id: 'k', name: 'k', agencyIds: [], createdById: 'u' } }
type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>
function setup() {
  const regs: Reg[] = []
  const handlers: Record<string, Handler> = {}
  registerTeamResultsTools(
    { tool: (n: string, d: string, s: Record<string, z.ZodTypeAny>, h: Handler) => { regs.push({ name: n, description: d, shape: s }); handlers[n] = h } } as never,
    tctx,
  )
  return { regs, handlers }
}

beforeEach(() => {
  innerResult = null
  inner.mockClear()
  agencyFindUnique.mockImplementation(async (q: { where: { id: string } }) =>
    q.where.id === 'A' ? { id: 'A', name: 'A', kind: 'WHITE_LABEL' } : q.where.id === 'B' ? { id: 'B', name: 'B', kind: 'HOUSE' } : null,
  )
})

describe('registration', () => {
  it('registers exactly the seven results tools, with agencyId and clientId and no clientAccountId or exportCsv', () => {
    const { regs } = setup()
    expect(regs.map((r) => r.name).sort()).toEqual(NAMES)
    for (const r of regs) {
      expect(Object.keys(r.shape)).toEqual(expect.arrayContaining(['agencyId', 'clientId']))
      expect(r.shape).not.toHaveProperty('clientAccountId')
      expect(r.shape).not.toHaveProperty('exportCsv')
      expect(r.description).not.toContain('exportCsv')
      expect(r.description).not.toContain('./in/')
    }
  })
  it('get_client_analytics has the team description', () => {
    const d = setup().regs.find((r) => r.name === 'get_client_analytics')!.description
    expect(d).toContain('Use window, or startDate and endDate for a period such as last month.')
    expect(d).toContain('never call it zero.')
  })
})

describe('calls', () => {
  it('passes the client as clientAccountId and scopes the inner context to the agency and client', async () => {
    const { handlers } = setup()
    await handlers.get_client_analytics({ agencyId: 'A', clientId: 'cA1', window: '7d' })
    expect(inner).toHaveBeenCalledTimes(1)
    const [name, ctx, args] = inner.mock.calls[0]
    expect(name).toBe('get_client_analytics')
    expect(args).toEqual({ clientAccountId: 'cA1', window: '7d' })
    expect(ctx.token.agencyId).toBe('A')
    expect(ctx.token.clientAccountId).toBe('cA1')
    expect(ctx.agency).toEqual({ id: 'A', name: 'A', kind: 'WHITE_LABEL' })
  })
  it('drops exportCsv if a caller passes it anyway', async () => {
    const { handlers } = setup()
    await handlers.gsc_query({ agencyId: 'A', clientId: 'cA1', exportCsv: true })
    expect(inner.mock.calls[0][2]).toEqual({ clientAccountId: 'cA1' })
  })
  it.each(NAMES)("%s refuses agency B's client under agency A and never runs the inner handler", async (name) => {
    const r = await setup().handlers[name]({ agencyId: 'A', clientId: 'cB1' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toBe(`Error: ${TEAM_CLIENT_REFUSAL}`)
    expect(inner).not.toHaveBeenCalled()
  })
  it('refuses an unknown agency', async () => {
    const r = await setup().handlers.list_past_work({ agencyId: 'Z', clientId: 'cA1' })
    expect(r.content[0].text).toBe(`Error: ${TEAM_AGENCY_REFUSAL}`)
    expect(inner).not.toHaveBeenCalled()
  })
  it('two agencies on one server each get their own agency', async () => {
    const { handlers } = setup()
    await handlers.get_rankings({ agencyId: 'A', clientId: 'cA1' })
    await handlers.get_rankings({ agencyId: 'B', clientId: 'cB1' })
    expect(inner.mock.calls.map((c) => [c[1].token.agencyId, c[1].agency.kind])).toEqual([['A', 'WHITE_LABEL'], ['B', 'HOUSE']])
  })
  it('strips the exportCsv hint from returned text', async () => {
    const r = await setup().handlers.ads_report({ agencyId: 'A', clientId: 'cA1' })
    expect(r.content[0].text).toBe('Ask again with a smaller limit.')
  })
})

describe('error tagging', () => {
  it('an error result from the borrowed tool is tagged with one fixed category and the caller still sees the text', async () => {
    innerResult = { content: [{ type: 'text', text: 'Error: Google said: quota for client acme.com' }], isError: true }
    const r = await setup().handlers.gsc_query({ agencyId: 'A', clientId: 'cA1' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toContain('quota for client acme.com')
    expect(logCategoryOf(r)).toBe('results_refused')
  })
  it('a successful result is not tagged', async () => {
    const r = await setup().handlers.gsc_query({ agencyId: 'A', clientId: 'cA1' })
    expect(logCategoryOf(r)).toBeNull()
  })
  it('our own scope refusals are not tagged', async () => {
    const { handlers } = setup()
    expect(logCategoryOf(await handlers.gsc_query({ agencyId: 'A', clientId: 'cB1' }))).toBeNull()
    expect(logCategoryOf(await handlers.gsc_query({ agencyId: 'Z', clientId: 'cA1' }))).toBeNull()
  })
})
