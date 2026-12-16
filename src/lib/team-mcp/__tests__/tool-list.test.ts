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
    const missing = (await listTools()).map((t) => t.name).filter((n) => !section.includes(`\`${n}\``))
    expect(missing).toEqual([])
  })

  it('no description mentions Magnet, exportCsv or get_client_ai_context', async () => {
    for (const t of await listTools()) {
      expect(t.description ?? '').not.toMatch(/Magnet|exportCsv|get_client_ai_context/)
    }
  })
})
