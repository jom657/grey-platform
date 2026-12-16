/**
 * @jest-environment node
 */
// The API docs page is built from the tools themselves; this checks it shows exactly what the server offers.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))
jest.mock('@/lib/tenant/db', () => ({ tenantDb: () => ({}) }))
jest.mock('@/lib/clients/create', () => ({ createClientRecord: jest.fn() }))
jest.mock('@/lib/clients/update', () => ({ applyClientAccountPatch: jest.fn() }))
jest.mock('../transcribe-queue', () => ({ queueTranscript: jest.fn() }))

import { describeTeamTools } from '../describe'
import { buildTeamMcpServer } from '../server'

type Listed = { name: string; description?: string; inputSchema: { properties?: Record<string, unknown>; required?: string[] } }

async function serverTools(): Promise<Listed[]> {
  const server = buildTeamMcpServer({ key: { id: 'k', name: 'k', agencyIds: [], createdById: 'u' } }, { baseUrl: 'http://localhost' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  await Promise.all([server.connect(a), client.connect(b)])
  const { tools } = await client.listTools()
  await client.close()
  return tools as Listed[]
}

const docs = () => describeTeamTools().flatMap((g) => g.tools)

describe('describeTeamTools', () => {
  it('matches the live server: every tool, text, argument and required flag', async () => {
    const live = (await serverTools()).map((t) => ({
      name: t.name,
      description: t.description,
      params: Object.keys(t.inputSchema.properties ?? {}),
      required: [...(t.inputSchema.required ?? [])].sort(),
    }))
    const shown = docs().map((t) => ({
      name: t.name,
      description: t.description,
      params: t.params.map((p) => p.name),
      required: t.params.filter((p) => p.required).map((p) => p.name).sort(),
    }))
    expect(shown).toEqual(live)
  })

  it('explains every argument', () => {
    // A size limit alone isn't an explanation.
    const said = (d: string) => d.replace(/(Up to [\d,]+ (characters|items)|At most [\d,]+)\./g, '').trim()
    const bare = docs().flatMap((t) => t.params.filter((p) => !said(p.description)).map((p) => `${t.name}.${p.name}`))
    expect(bare).toEqual([])
  })

  it('says types and limits in plain words', () => {
    const find = (tool: string, param: string) => docs().find((t) => t.name === tool)?.params.find((p) => p.name === param)
    expect(find('create_task', 'title')).toMatchObject({ type: 'text', required: true })
    expect(find('create_task', 'title')?.description).toContain('Up to 200 characters.')
    expect(find('create_task', 'priority')).toMatchObject({ type: 'one of: LOW, MEDIUM, HIGH, URGENT', required: false })
    expect(find('update_task', 'dueDate')?.type).toBe('text or null')
    expect(find('create_clients', 'clients')?.type).toBe('list of object')
  })

  it('the written reference (docs/MCP-REFERENCE.md) names every argument in its tool\'s row', () => {
    const doc = readFileSync(path.join(process.cwd(), 'docs/MCP-REFERENCE.md'), 'utf8')
    const rows = doc.slice(doc.indexOf('## Team agent MCP (internal)')).split('\n')
    const missing = docs().flatMap((t) => {
      const row = rows.find((l) => l.startsWith(`| \`${t.name}\` |`)) ?? ''
      const args = row.split(' | ')[1] ?? ''
      return t.params.filter((p) => !new RegExp(`\\b${p.name}\\b`).test(args)).map((p) => `${t.name}.${p.name}`)
    })
    expect(missing).toEqual([])
  })

  it('every group has tools', () => {
    for (const g of describeTeamTools()) expect(g.tools.length).toBeGreaterThan(0)
  })
})
