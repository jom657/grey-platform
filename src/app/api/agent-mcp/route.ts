import { NextResponse } from 'next/server'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { verifyAgentRunToken } from '@/lib/agency-agents/run-token'
import { loadRunContext } from '@/lib/agency-agents/run-context'
import { buildAgentMcpServer } from '@/lib/agency-agents/mcp/server'
import { checkAgentMcpRateLimit } from '@/lib/agency-agents/mcp/rate-limit'

export const runtime = 'nodejs'

/** MCP endpoint for agency agents. Auth is the signed run token in `Authorization: Bearer` only. */
async function handle(request: Request): Promise<Response> {
  const m = /^bearer\s+(\S+)$/i.exec(request.headers.get('authorization')?.trim() ?? '')
  const token = m ? verifyAgentRunToken(m[1]) : null
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let server: ReturnType<typeof buildAgentMcpServer> | null = null
  try {
    const limit = await checkAgentMcpRateLimit(token.chatId)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Too many requests' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
      )
    }
    const ctx = await loadRunContext(token)
    if ('error' in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status })

    server = buildAgentMcpServer(ctx)
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless
      enableJsonResponse: true,
    })
    await server.connect(transport)
    return await transport.handleRequest(request)
  } catch (e) {
    console.error('[agent-mcp] request error:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  } finally {
    await server?.close().catch(() => {})
  }
}

export const POST = handle
export const GET = handle
