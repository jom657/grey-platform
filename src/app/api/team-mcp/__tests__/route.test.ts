/**
 * @jest-environment node
 */
import { createHash } from 'node:crypto'

const keyFindUnique = jest.fn()
const keyUpdate = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    teamAgentKey: {
      findUnique: (...a: unknown[]) => keyFindUnique(...a),
      update: (...a: unknown[]) => keyUpdate(...a),
    },
    teamToolCall: { create: jest.fn() },
    agency: { findUnique: jest.fn() },
  },
}))
jest.mock('@/lib/tenant/db', () => ({ tenantDb: () => ({}) }))
// The client write helpers (create_client, update_client_details) reach the vault queue, which opens Redis
// at import: this test is about the route (key, limit, batch), so those helpers are stubs.
jest.mock('@/lib/clients/create', () => ({ createClientRecord: jest.fn() }))
jest.mock('@/lib/clients/update', () => ({ applyClientAccountPatch: jest.fn() }))
jest.mock('@/lib/agents/queue', () => ({
  getRedisConnection: () => {
    throw new Error('no redis')
  },
}))

import { POST, GET } from '../route'
import { resetAgentMcpRateLimitForTests } from '@/lib/agency-agents/mcp/rate-limit'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const GOOD = 'tmk_goodkey0123456789'
const keys: Record<string, { id: string; name: string; agencyIds: string[]; createdById: string; revokedAt: Date | null }> = {
  [sha(GOOD)]: { id: 'key1', name: 'Discord', agencyIds: [], createdById: 'u1', revokedAt: null },
  [sha('tmk_flood')]: { id: 'keyFlood', name: 'Flood', agencyIds: [], createdById: 'u1', revokedAt: null },
  [sha('tmk_revoked')]: { id: 'keyR', name: 'Old', agencyIds: [], createdById: 'u1', revokedAt: new Date() },
}

const rpc = (authorization: string | null, body: unknown = { jsonrpc: '2.0', id: 1, method: 'tools/list' }, url = 'http://localhost/api/team-mcp') =>
  new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(authorization ? { authorization } : {}),
    },
    body: JSON.stringify(body),
  })

beforeEach(() => {
  jest.resetAllMocks()
  resetAgentMcpRateLimitForTests()
  keyFindUnique.mockImplementation(async (q: { where: { keyHash: string } }) => keys[q.where.keyHash] ?? null)
  keyUpdate.mockResolvedValue({})
})

describe('/api/team-mcp', () => {
  it('401 with no Authorization header', async () => {
    const res = await POST(rpc(null))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('401 for an /api/mcp access key (no tmk_ prefix), a revoked key, an unknown key and a query-string key', async () => {
    expect((await POST(rpc('Bearer mm_sk_someAccessKey'))).status).toBe(401)
    expect((await POST(rpc('Bearer tmk_revoked'))).status).toBe(401)
    expect((await POST(rpc('Bearer tmk_unknown'))).status).toBe(401)
    expect((await POST(rpc(null, undefined, `http://localhost/api/team-mcp?api_key=${GOOD}`))).status).toBe(401)
    expect((await POST(rpc(null, undefined, `http://localhost/api/team-mcp?token=${GOOD}`))).status).toBe(401)
  })

  it('answers a valid key (lowercase bearer too)', async () => {
    const res = await POST(rpc(`bearer ${GOOD}`, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.result.serverInfo.name).toBe('team-agents')
  })

  it('GET is 405 with Allow: POST before any key work', async () => {
    const res = await GET(new Request('http://localhost/api/team-mcp', { headers: { authorization: `Bearer ${GOOD}` } }))
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('POST')
    expect(keyFindUnique).not.toHaveBeenCalled()
  })

  it('429 with Retry-After (at most 60) after 300 calls per key in a minute', async () => {
    for (let i = 0; i < 300; i++) expect((await POST(rpc('Bearer tmk_flood'))).status).not.toBe(429)
    const res = await POST(rpc('Bearer tmk_flood'))
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(Number(res.headers.get('retry-after'))).toBeLessThanOrEqual(60)
    expect(await res.json()).toEqual({ error: 'Too many requests' })
    // Another key has its own bucket.
    expect((await POST(rpc(`Bearer ${GOOD}`))).status).not.toBe(429)
  })

  it('400 for a JSON-RPC batch, after auth', async () => {
    const res = await POST(rpc(`Bearer ${GOOD}`, [{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Batch requests aren't supported." })
    expect((await POST(rpc(null, []))).status).toBe(401)
  })

  it('500 with no detail when the key lookup throws', async () => {
    keyFindUnique.mockRejectedValue(new Error('SECRET db detail'))
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(rpc(`Bearer ${GOOD}`))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Internal error' })
    spy.mockRestore()
  })
})
