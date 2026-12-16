/**
 * @jest-environment node
 */
// The real server's tool list: every tool is in the team section of docs/MCP-REFERENCE.md, there are 35,
// and no description shows internal names to the agent's users.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))
jest.mock('@/lib/tenant/db', () => ({ tenantDb: () => ({}) }))
// Modules that open Redis at import (see server.test.ts).
jest.mock('@/lib/clients/create', () => ({ createClientRecord: jest.fn() }))
jest.mock('@/lib/clients/update', () => ({ applyClientAccountPatch: jest.fn() }))
jest.mock('../transcribe-queue', () => ({ queueTranscript: jest.fn() }))

import { buildTeamMcpServer } from '../server'

const EXPECTED_TOOLS = 35

async function listTools(): Promise<{ name: string; description?: string }[]> {
  const server = buildTeamMcpServer({ key: { id: 'k', name: 'k', agencyIds: [], createdById: 'u' } }, { baseUrl: 'http://localhost' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  await Promise.all([server.connect(a), client.connect(b)])
  const { tools } = await client.listTools()
  await client.close()
  return tools
}

function teamSection(): string {
  const doc = readFileSync(path.join(process.cwd(), 'docs/MCP-REFERENCE.md'), 'utf8')
  const start = doc.indexOf('## Team agent MCP (internal)')
  expect(start).toBeGreaterThan(-1)
  return doc.slice(start)
}

describe('team tool list', () => {
  it('has 35 tools', async () => {
    expect((await listTools()).length).toBe(EXPECTED_TOOLS)
  })

  it('documents every tool in the team section of the reference', async () => {
    const section = teamSection()
    // A table row per tool: a mention in prose doesn't count.
    const rows = section.split('\n').filter((l) => l.startsWith('|'))
    const missing = (await listTools()).map((t) => t.name).filter((n) => !rows.some((l) => l.startsWith(`| \`${n}\` |`)))
    expect(missing).toEqual([])
  })

  it('every tool name the skill mentions is a real tool', async () => {
    const skill = readFileSync(path.join(process.cwd(), 'docs/agent-skills/platform-assistant/SKILL.md'), 'utf8')
    // Argument and value names that appear in backticks but are not tools.
    const notTools = new Set(['force', 'replace', 'window', 'startDate', 'endDate', 'expectedUpdatedAt', 'onReport', 'not_connected', 'not_available', 'no_recent_data', 'team_agents'])
    const names = new Set([...skill.matchAll(/`([a-z]+(?:_[a-z0-9]+)+)`/g)].map((m) => m[1]).filter((n) => !notTools.has(n)))
    const real = new Set((await listTools()).map((t) => t.name))
    expect([...names].filter((n) => !real.has(n))).toEqual([])
  })

  it('the analytics description names every way a number can be missing', async () => {
    const d = (await listTools()).find((t) => t.name === 'get_client_analytics')?.description ?? ''
    for (const w of ['not_connected', 'not_available', 'no_recent_data', 'unavailable', 'never call it zero']) expect(d).toContain(w)
  })

  it('no description mentions Magnet, exportCsv or get_client_ai_context', async () => {
    for (const t of await listTools()) {
      expect(t.description ?? '').not.toMatch(/Magnet|exportCsv|get_client_ai_context/)
    }
  })
})
