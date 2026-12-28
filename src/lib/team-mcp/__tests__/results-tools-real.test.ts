/**
 * @jest-environment node
 */
// The real borrowed tools: nothing the team endpoint shows may mention exportCsv, ./in/ or "this chat".
const AGENCIES = ['A', 'B']
const CLIENTS: Record<string, string> = { cA: 'A', cB: 'B' }
const WORK = [
  { id: 'dA', clientAccountId: 'cA', access: 'AGENCY', kind: 'PLAN', title: 'Agency plan', agentKey: 'seo', createdAt: new Date('2026-12-02') },
  { id: 'dT', clientAccountId: 'cA', access: 'TEAM', kind: 'PLAN', title: 'Team plan', agentKey: 'assistant', createdAt: new Date('2026-12-01') },
  { id: 'dB', clientAccountId: 'cB', access: 'TEAM', kind: 'PLAN', title: 'Other agency plan', agentKey: 'assistant', createdAt: new Date('2026-12-01') },
]
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    agency: { findUnique: async (q: { where: { id: string } }) => (AGENCIES.includes(q.where.id) ? { id: q.where.id, name: q.where.id, kind: 'WHITE_LABEL' } : null) },
  },
}))
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: { findFirst: async (q: { where: { id: string } }) => (CLIENTS[q.where.id] === agencyId ? { id: q.where.id } : null) },
    agentDeliverable: {
      findMany: async (q: { where: { clientAccountId: string; access?: string } }) =>
        WORK.filter((d) => CLIENTS[d.clientAccountId] === agencyId && d.clientAccountId === q.where.clientAccountId && (!q.where.access || d.access === q.where.access)),
    },
    blogPost: { findMany: async () => [] },
  }),
}))

import { registerTeamResultsTools } from '../results-tools'

it('no real description or shape text mentions exportCsv, ./in/ or this chat', () => {
  const seen: { name: string; description: string; shape: Record<string, unknown> }[] = []
  registerTeamResultsTools(
    { tool: (name: string, description: string, shape: Record<string, unknown>) => { seen.push({ name, description, shape }) } } as never,
    { key: { id: 'k', name: 'k', agencyIds: [], createdById: 'u' } },
  )
  expect(seen.map((s) => s.name).sort()).toEqual(['ads_report', 'ga4_report', 'gbp_read', 'get_client_analytics', 'get_rankings', 'gsc_query', 'list_past_work'])
  for (const s of seen) {
    expect(s.description).not.toMatch(/exportCsv|\.\/in\/|this chat/)
    expect(Object.keys(s.shape)).not.toContain('exportCsv')
  }
  expect(seen.find((s) => s.name === 'ads_report')!.description).toContain('Reports:')
})

it('team-mcp list_past_work still returns both', async () => {
  const handlers: Record<string, (a: object) => Promise<{ content: { text: string }[] }>> = {}
  registerTeamResultsTools(
    { tool: (name: string, _d: string, _s: object, h: never) => { handlers[name] = h } } as never,
    { key: { id: 'k', name: 'k', agencyIds: [], createdById: 'u' } },
  )
  const r = await handlers.list_past_work({ agencyId: 'A', clientId: 'cA' })
  expect(JSON.parse(r.content[0].text).deliverables.map((d: { title: string }) => d.title)).toEqual(['Agency plan', 'Team plan'])
})
