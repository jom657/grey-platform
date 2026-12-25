/**
 * @jest-environment node
 */
const toolCallCreate = jest.fn()
const agencyFindUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    agentToolCall: { create: (...a: unknown[]) => toolCallCreate(...a) },
    agency: { findUnique: (...a: unknown[]) => agencyFindUnique(...a) },
  },
}))
const clientFindFirst = jest.fn()
const clientFindMany = jest.fn()
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: () => ({ clientAccount: { findFirst: (...a: unknown[]) => clientFindFirst(...a), findMany: (...a: unknown[]) => clientFindMany(...a) } }),
}))
jest.mock('@/lib/agents/queue', () => ({
  getRedisConnection: () => {
    throw new Error('no redis')
  },
}))

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildAgentMcpServer } from '../mcp/server'
import { signAgentRunToken } from '../run-token'
import { resetAgentMcpRateLimitForTests } from '../mcp/rate-limit'
import { POST, GET } from '@/app/api/agent-mcp/route'
import type { RunContext } from '../run-context'

const ctx: RunContext = {
  token: { agencyId: 'agA', clientAccountId: null, chatId: 'chat1', agentKey: 'assistant', access: 'AGENCY', exp: Date.now() + 60_000 },
  agency: { id: 'agA', kind: 'WHITE_LABEL', name: 'A' },
}

async function connect(c: RunContext) {
  const server = buildAgentMcpServer(c)
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 't', version: '1' })
  await Promise.all([server.connect(a), client.connect(b)])
  return { server, client }
}

beforeEach(() => {
  jest.resetAllMocks()
  process.env.AUTH_SECRET = 'test-secret'
  resetAgentMcpRateLimitForTests()
  toolCallCreate.mockResolvedValue({})
})

describe('buildAgentMcpServer', () => {
  it('lists exactly the nineteen tools', async () => {
    const { client } = await connect(ctx)
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'gbp_read', 'gsc_query', 'ga4_report', 'ads_report', 'drive_list', 'drive_read', 'keyword_data', 'serp_check', 'get_client', 'get_client_analytics', 'get_rankings', 'list_clients', 'list_past_work',
        'generate_image', 'list_tasks', 'propose_brain_update', 'propose_deliverable', 'propose_task', 'propose_action',
      ].sort(),
    )
  })

  it('logs one AgentToolCall per call without args', async () => {
    clientFindFirst.mockResolvedValue(null)
    const { client } = await connect(ctx)
    const r = await client.callTool({ name: 'get_client', arguments: { clientAccountId: 'secret-arg-id' } })
    expect(r.isError).toBe(true)
    expect(toolCallCreate).toHaveBeenCalledTimes(1)
    const data = toolCallCreate.mock.calls[0][0].data
    expect(data).toMatchObject({
      agencyId: 'agA', clientAccountId: null, chatId: 'chat1', agentKey: 'assistant', tool: 'get_client', ok: false,
    })
    expect(typeof data.ms).toBe('number')
    expect(data.error).toContain("isn't available")
    expect(Object.keys(data).sort()).toEqual(['agencyId', 'agentKey', 'chatId', 'clientAccountId', 'error', 'ms', 'ok', 'tool'])
  })

  it('logs ok true with the token client when no client arg', async () => {
    clientFindMany.mockResolvedValue([])
    const { client } = await connect({ ...ctx, token: { ...ctx.token, clientAccountId: 'cTok' } })
    await client.callTool({ name: 'list_clients', arguments: {} })
    expect(toolCallCreate.mock.calls[0][0].data).toMatchObject({ ok: true, clientAccountId: 'cTok', tool: 'list_clients' })
  })

  it('a failing log write still returns the tool result', async () => {
    toolCallCreate.mockRejectedValue(new Error('db down'))
    clientFindMany.mockResolvedValue([])
    const { client } = await connect(ctx)
    const r = await client.callTool({ name: 'list_clients', arguments: {} })
    expect(r.isError).toBeFalsy()
  })

  it('a thrown tool error becomes a generic error and is logged', async () => {
    clientFindMany.mockRejectedValue(new Error('SECRET internal detail'))
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = await connect(ctx)
    const r = await client.callTool({ name: 'list_clients', arguments: {} })
    expect(r.isError).toBe(true)
    expect(JSON.stringify(r)).not.toContain('SECRET')
    expect(JSON.stringify(r)).toContain('Something went wrong running this tool. Try again.')
    expect(toolCallCreate.mock.calls[0][0].data).toMatchObject({ ok: false, error: 'Unhandled error: Error' })
    expect(JSON.stringify(toolCallCreate.mock.calls[0][0])).not.toContain('SECRET')
    expect(spy).toHaveBeenCalledWith('[agent-mcp] tool list_clients threw:', 'SECRET internal detail')
    spy.mockRestore()
  })

  it('a refused foreign id is logged as the token client, not the probed id', async () => {
    const { client } = await connect({ ...ctx, token: { ...ctx.token, clientAccountId: 'cTok' } })
    const r = await client.callTool({ name: 'get_client', arguments: { clientAccountId: 'foreign-probe' } })
    expect(r.isError).toBe(true)
    const data = toolCallCreate.mock.calls[0][0].data
    expect(data.clientAccountId).toBe('cTok')
    expect(JSON.stringify(data)).not.toContain('foreign-probe')
  })
})

it('no tool text tells an AGENCY run about team chats or access levels', async () => {
  const { client } = await connect(ctx)
  const { tools } = await client.listTools()
  expect(JSON.stringify(tools)).not.toMatch(/\b(our|platform|internal) team\b|team[- ](chat|run|work|only)|access level|\bTEAM\b/i)
})

describe('/api/agent-mcp route', () => {
  const rpc = (token: string | null, extra: Record<string, string> = {}, url = 'http://localhost/api/agent-mcp') =>
    new Request(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...extra,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
  const sign = (over: Partial<Parameters<typeof signAgentRunToken>[0]> = {}, opts?: Parameters<typeof signAgentRunToken>[1]) =>
    signAgentRunToken({ agencyId: 'agency_magnet', clientAccountId: null, chatId: 'chatR', agentKey: 'assistant', access: 'AGENCY', ...over }, opts)!

  it('401 for a token without an access level, signed before the deploy', async () => {
    expect((await POST(rpc(sign({ access: undefined })))).status).toBe(401)
  })

  it('401 with no token, a tampered token, an expired token or a query-string token', async () => {
    expect((await POST(rpc(null))).status).toBe(401)
    const t = sign()
    const flipped = t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A')
    expect((await POST(rpc(flipped))).status).toBe(401)
    expect((await POST(rpc(sign({}, { now: Date.now() - 3_600_000 })))).status).toBe(401)
    expect((await POST(rpc(null, {}, `http://localhost/api/agent-mcp?token=${t}`))).status).toBe(401)
    const res = await POST(rpc('garbage'))
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(agencyFindUnique).not.toHaveBeenCalled()
  })

  it('accepts a lowercase bearer scheme', async () => {
    agencyFindUnique.mockResolvedValue({ id: 'agency_magnet', kind: 'HOUSE', name: 'House', features: [] })
    const req = rpc(null, { authorization: `bearer ${sign()}` })
    expect((await POST(req)).status).toBe(200)
  })

  it('403 when the agency lacks the agent feature', async () => {
    agencyFindUnique.mockResolvedValue({ id: 'agB', kind: 'WHITE_LABEL', name: 'B', features: [] })
    const res = await POST(rpc(sign({ agencyId: 'agB' })))
    expect(res.status).toBe(403)
    expect(typeof (await res.json()).error).toBe('string')
  })

  it('a TEAM token works on the same agency', async () => {
    agencyFindUnique.mockResolvedValue({ id: 'agB', kind: 'WHITE_LABEL', name: 'B', features: [] })
    expect((await POST(rpc(sign({ agencyId: 'agB', access: 'TEAM' })))).status).toBe(200)
  })

  it('200 for tools/list with a valid house-agency token', async () => {
    agencyFindUnique.mockResolvedValue({ id: 'agency_magnet', kind: 'HOUSE', name: 'House', features: [] })
    const res = await POST(rpc(sign()))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.result.tools).toHaveLength(19)
  })

  it('500 with no detail when loading the context throws', async () => {
    agencyFindUnique.mockRejectedValue(new Error('SECRET db detail'))
    const res = await POST(rpc(sign()))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Internal error' })
  })

  it('429 with Retry-After after 120 calls in a chat', async () => {
    agencyFindUnique.mockResolvedValue({ id: 'agency_magnet', kind: 'HOUSE', name: 'House', features: [] })
    const t = sign({ chatId: 'floodChat' })
    for (let i = 0; i < 120; i++) await POST(rpc(t))
    const res = await POST(rpc(t))
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await res.json()).toEqual({ error: 'Too many requests' })
  })

  it('GET is 405 with Allow: POST before any token, limiter or database work', async () => {
    const res = await GET(
      new Request('http://localhost/api/agent-mcp', { headers: { authorization: `Bearer ${sign({ chatId: 'getChat' })}` } }),
    )
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('POST')
    expect(await res.json()).toEqual({ error: 'Method not allowed' })
    expect(agencyFindUnique).not.toHaveBeenCalled()
  })

  it('400 for a JSON-RPC batch, after auth, and does not reach the transport', async () => {
    agencyFindUnique.mockResolvedValue({ id: 'agency_magnet', kind: 'HOUSE', name: 'House', features: [] })
    const batch = new Request('http://localhost/api/agent-mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${sign()}` },
      body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]),
    })
    const res = await POST(batch)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Batch requests aren't supported." })
    const noAuth = new Request('http://localhost/api/agent-mcp', { method: 'POST', body: '[]' })
    expect((await POST(noAuth)).status).toBe(401)
  })

  it('malformed JSON is left to the transport (a JSON-RPC parse error, not a 500)', async () => {
    agencyFindUnique.mockResolvedValue({ id: 'agency_magnet', kind: 'HOUSE', name: 'House', features: [] })
    const res = await POST(
      new Request('http://localhost/api/agent-mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${sign()}` },
        body: '{not json',
      }),
    )
    expect(res.status).toBe(400)
  })
})
