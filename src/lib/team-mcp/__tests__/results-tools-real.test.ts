/**
 * @jest-environment node
 */
// The real borrowed tools: nothing the team endpoint shows may mention exportCsv, ./in/ or "this chat".
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))
jest.mock('@/lib/tenant/db', () => ({ tenantDb: () => ({}) }))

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
