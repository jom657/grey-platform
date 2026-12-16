import { NextResponse } from 'next/server'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { verifyTeamKey } from '@/lib/team-mcp/keys'
import { buildTeamMcpServer } from '@/lib/team-mcp/server'
import { checkAgentMcpRateLimit } from '@/lib/agency-agents/mcp/rate-limit'
import { TEAM_KEY_LIMIT } from '@/lib/team-mcp/limits'
import { appUrl } from '@/lib/app-url'

export const runtime = 'nodejs'

/**
 * MCP endpoint for our team's own agents. Auth is a team agent key (`tmk_...`) in
 * `Authorization: Bearer` only; `/api/mcp` access keys and query strings are refused.
 */
async function handle(request: Request): Promise<Response> {
  let server: ReturnType<typeof buildTeamMcpServer> | null = null
  try {
    const key = await verifyTeamKey(request.headers.get('authorization'))
    if (!key) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const limit = await checkAgentMcpRateLimit(`team-key:${key.id}`, Date.now(), TEAM_KEY_LIMIT)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Too many requests' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
      )
    }

    // Read the body once: JSON-RPC batches are refused so the per-key limit counts calls.
    const raw = await request.text()
    let parsedBody: unknown
    try {
      parsedBody = raw ? JSON.parse(raw) : undefined
    } catch {
      parsedBody = undefined // malformed: the transport answers with a parse error
    }
    if (Array.isArray(parsedBody)) {
      return NextResponse.json({ error: "Batch requests aren't supported." }, { status: 400 })
    }

    // Links the tools hand out use the app's public URL, never the request's host.
    server = buildTeamMcpServer({ key }, { baseUrl: appUrl('/').origin })
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless
      enableJsonResponse: true,
    })
    await server.connect(transport)
    return await transport.handleRequest(
      new Request(request.url, { method: request.method, headers: request.headers, body: raw || undefined }),
      parsedBody === undefined ? undefined : { parsedBody },
    )
  } catch (e) {
    console.error('[team-mcp] request error:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  } finally {
    await server?.close().catch(() => {})
  }
}

export const POST = handle

/** No SSE stream: the SDK client treats 405 as "server has no stream" and stops reconnecting. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Next route signature; the request is deliberately ignored
export async function GET(_request: Request): Promise<Response> {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405, headers: { Allow: 'POST' } })
}
