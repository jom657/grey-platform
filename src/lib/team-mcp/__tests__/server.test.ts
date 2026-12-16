/**
 * @jest-environment node
 */
const toolCallCreate = jest.fn()
const agencyFindUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    teamToolCall: { create: (...a: unknown[]) => toolCallCreate(...a) },
    agency: { findUnique: (...a: unknown[]) => agencyFindUnique(...a) },
  },
}))
const clientFindFirst = jest.fn()
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: () => ({ clientAccount: { findFirst: (...a: unknown[]) => clientFindFirst(...a) } }),
}))

// The real write tools run (for the log category tests); their helpers are stubs. The client write
// helpers reach the vault queue, which opens Redis at import, so they are mocked here.
jest.mock('@/lib/clients/create', () => ({ createClientRecord: jest.fn() }))
jest.mock('@/lib/clients/update', () => ({ applyClientAccountPatch: jest.fn() }))
const findDuplicateClient = jest.fn()
jest.mock('@/lib/intake/submissions', () => ({ findDuplicateClient: (...a: unknown[]) => findDuplicateClient(...a) }))
const updateBrain = jest.fn()
// The file tools' queue module imports @/lib/agents/queue, which opens a real Redis queue at import.
jest.mock('../transcribe-queue', () => ({ queueTranscript: jest.fn() }))
jest.mock('@/lib/clients/brain-api', () => ({
  ...jest.requireActual('@/lib/clients/brain-api'),
  updateClientAiContextSections: (...a: unknown[]) => updateBrain(...a),
}))

const checkAgencyLimit = jest.fn()
jest.mock('../limits', () => ({
  ...jest.requireActual('../limits'),
  checkAgencyLimit: (...a: unknown[]) => checkAgencyLimit(...a),
}))

// Probe tools registered through the same hook as the read tools, register probe tools through the same hook so
// the wrapper is exercised exactly as a real tool will be.
const probe = { behaviour: 'scope' as 'scope' | 'throw' | 'longError' }
jest.mock('../read-tools', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories can't use imports
  const { z } = require('zod')
  return {
    registerTeamReadTools: (server: { tool: (...a: unknown[]) => unknown }, ctx: unknown) => {
      server.tool('probe_client', 'test probe', { agencyId: z.string(), clientId: z.string() }, async (args: { agencyId: string; clientId: string }) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { assertClient } = require('../context')
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { ok, err } = require('@/lib/agency-agents/mcp/tool-kit')
        if (probe.behaviour === 'throw') throw new Error('SECRET internal detail')
        if (probe.behaviour === 'longError') return err('x'.repeat(500))
        const c = await assertClient(ctx, args.agencyId, args.clientId)
        if ('error' in c) return err(c.error)
        return ok({ id: c.id, secretResult: 'RESULT-VALUE' })
      })
      server.tool('probe_none', 'test probe without ids', {}, async () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { ok } = require('@/lib/agency-agents/mcp/tool-kit')
        return ok({ fine: true })
      })
    },
  }
})

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildTeamMcpServer } from '../server'
import { TEAM_AGENCY_REFUSAL } from '../context'
import { BrainApiError } from '@/lib/clients/brain-api'
import type { TeamContext } from '../context'

const onlyA: TeamContext = { key: { id: 'keyA', name: 'A only', agencyIds: ['A'], createdById: 'u1' } }
const all: TeamContext = { key: { id: 'keyAll', name: 'All', agencyIds: [], createdById: 'u1' } }

async function connect(ctx: TeamContext) {
  const server = buildTeamMcpServer(ctx, { baseUrl: 'https://app.example.test' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 't', version: '1' })
  await Promise.all([server.connect(a), client.connect(b)])
  return client
}

beforeEach(() => {
  jest.resetAllMocks()
  probe.behaviour = 'scope'
  toolCallCreate.mockResolvedValue({})
  agencyFindUnique.mockImplementation(async (q: { where: { id: string } }) =>
    ({ A: { id: 'A', name: 'Agency A' }, B: { id: 'B', name: 'Agency B' } })[q.where.id] ?? null,
  )
  clientFindFirst.mockResolvedValue(null)
  checkAgencyLimit.mockResolvedValue({ ok: true })
})

describe('per-agency call limit', () => {
  it('an agency over its limit gets the wait text, the tool body never runs, and the row says agency_rate_limited', async () => {
    checkAgencyLimit.mockResolvedValue({ ok: false, retryAfterSec: 12 })
    clientFindFirst.mockResolvedValue({ id: 'cA1' })
    const client = await connect(all)
    const r = await client.callTool({ name: 'probe_client', arguments: { agencyId: 'A', clientId: 'cA1' } })
    expect(r.isError).toBe(true)
    expect(JSON.stringify(r.content)).toContain('This agency has reached its limit of 60 calls a minute. Try again in 12 seconds.')
    expect(checkAgencyLimit).toHaveBeenCalledWith('A')
    expect(clientFindFirst).not.toHaveBeenCalled()
    expect(toolCallCreate).toHaveBeenCalledTimes(1)
    expect(toolCallCreate.mock.calls[0][0].data).toMatchObject({ tool: 'probe_client', agencyId: 'A', ok: false, error: 'agency_rate_limited' })
  })

  it('a tool with no agencyId never checks the limit', async () => {
    const client = await connect(all)
    await client.callTool({ name: 'probe_none', arguments: {} })
    expect(checkAgencyLimit).not.toHaveBeenCalled()
  })

  it('an agency the key does not cover never checks the limit and gets the refusal', async () => {
    const client = await connect(onlyA)
    const r = await client.callTool({ name: 'probe_client', arguments: { agencyId: 'B', clientId: 'cB1' } })
    expect(checkAgencyLimit).not.toHaveBeenCalled()
    expect(JSON.stringify(r.content)).toContain(TEAM_AGENCY_REFUSAL)
  })
})

describe('buildTeamMcpServer logging', () => {
  it("a key limited to agency A calling with agency B's id is refused with the shared text and logged ok: false", async () => {
    const client = await connect(onlyA)
    const r = await client.callTool({ name: 'probe_client', arguments: { agencyId: 'B', clientId: 'cB1' } })
    expect(r.isError).toBe(true)
    expect(JSON.stringify(r.content)).toContain(TEAM_AGENCY_REFUSAL)
    expect(toolCallCreate).toHaveBeenCalledTimes(1)
    const data = toolCallCreate.mock.calls[0][0].data
    expect(data).toMatchObject({ keyId: 'keyA', tool: 'probe_client', agencyId: 'B', clientAccountId: 'cB1', ok: false, error: TEAM_AGENCY_REFUSAL })
    expect(typeof data.ms).toBe('number')
    expect(Object.keys(data).sort()).toEqual(['agencyId', 'clientAccountId', 'error', 'keyId', 'ms', 'ok', 'tool'])
    expect(clientFindFirst).not.toHaveBeenCalled()
  })

  it('a successful call logs ok: true, no error, and never the result', async () => {
    clientFindFirst.mockResolvedValue({ id: 'cA1' })
    const client = await connect(all)
    const r = await client.callTool({ name: 'probe_client', arguments: { agencyId: 'A', clientId: 'cA1' } })
    expect(r.isError).toBeFalsy()
    const data = toolCallCreate.mock.calls[0][0].data
    expect(data).toMatchObject({ keyId: 'keyAll', agencyId: 'A', clientAccountId: 'cA1', ok: true, error: null })
    expect(JSON.stringify(toolCallCreate.mock.calls[0][0])).not.toContain('RESULT-VALUE')
  })

  it('a tool without ids logs null agency and client', async () => {
    const client = await connect(all)
    await client.callTool({ name: 'probe_none', arguments: {} })
    expect(toolCallCreate.mock.calls[0][0].data).toMatchObject({ tool: 'probe_none', agencyId: null, clientAccountId: null, ok: true })
  })

  it('a thrown error becomes a generic tool error, logged as "internal", message only in the server log', async () => {
    probe.behaviour = 'throw'
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const client = await connect(all)
    const r = await client.callTool({ name: 'probe_client', arguments: { agencyId: 'A', clientId: 'cA1' } })
    expect(r.isError).toBe(true)
    expect(JSON.stringify(r)).toContain('Something went wrong. Try again.')
    expect(JSON.stringify(r)).not.toContain('SECRET')
    expect(toolCallCreate.mock.calls[0][0].data).toMatchObject({ ok: false, error: 'internal' })
    expect(JSON.stringify(toolCallCreate.mock.calls[0][0])).not.toContain('SECRET')
    expect(spy).toHaveBeenCalledWith('[team-mcp] tool probe_client threw:', 'SECRET internal detail')
    spy.mockRestore()
  })

  it('a long tool error is cut to 200 characters in the log', async () => {
    probe.behaviour = 'longError'
    const client = await connect(all)
    await client.callTool({ name: 'probe_client', arguments: { agencyId: 'A', clientId: 'cA1' } })
    const data = toolCallCreate.mock.calls[0][0].data
    expect(data.error).toBe('x'.repeat(200))
  })

  it('a failed log write still returns the tool result', async () => {
    toolCallCreate.mockRejectedValue(new Error('db down'))
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const client = await connect(all)
    const r = await client.callTool({ name: 'probe_none', arguments: {} })
    expect(r.isError).toBeFalsy()
    expect(spy).toHaveBeenCalledWith('[team-mcp] tool call log failed:', 'db down')
    spy.mockRestore()
  })

  it('argument-derived refusal text goes to the caller in full but the log holds only a fixed category', async () => {
    clientFindFirst.mockResolvedValue({ id: 'cA1' })
    findDuplicateClient.mockResolvedValue({ name: 'Secret Biz Name', clientAccountId: 'cX9' })
    updateBrain.mockRejectedValue(new BrainApiError('List "Target keywords": "secret keyword text…" is over 80 characters.'))
    const client = await connect(all)

    const unknown = await client.callTool({ name: 'update_client_details', arguments: { agencyId: 'A', clientId: 'cA1', fields: { secretFieldName: 1 } } })
    expect(JSON.stringify(unknown.content)).toContain('Unknown fields: secretFieldName')
    const dup = await client.callTool({ name: 'create_client', arguments: { agencyId: 'A', fields: { businessName: 'Acme' } } })
    expect(JSON.stringify(dup.content)).toContain('Secret Biz Name')
    const brain = await client.callTool({ name: 'update_client_brain', arguments: { agencyId: 'A', clientId: 'cA1', section: 'targetKeywords', mode: 'append', content: 'x' } })
    expect(JSON.stringify(brain.content)).toContain('secret keyword text')

    const rows = toolCallCreate.mock.calls.map((c) => c[0].data)
    expect(rows.map((r) => [r.tool, r.ok, r.error])).toEqual([
      ['update_client_details', false, 'unknown_fields'],
      ['create_client', false, 'duplicate_client'],
      ['update_client_brain', false, 'brain_refused'],
    ])
    expect(JSON.stringify(rows)).not.toMatch(/secretFieldName|Secret Biz|secret keyword/)
  })
})
