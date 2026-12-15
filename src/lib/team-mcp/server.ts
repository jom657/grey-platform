import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import prisma from '@/lib/prisma'
import { err, type AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import type { TeamContext } from './context'
import { logCategoryOf } from './log-category'
import { registerTeamReadTools } from './read-tools'
import { registerTeamWriteTools } from './write-tools'
import { registerTeamFileTools } from './file-tools'

const GENERIC_FAILURE = 'Something went wrong. Try again.'
const MAX_LOG_TEXT = 200

type ToolResult = { content?: { type: string; text?: string }[]; isError?: boolean }

function resultErrorText(r: ToolResult): string {
  const text = r.content?.find((c) => c.type === 'text')?.text ?? ''
  return text.replace(/^Error:\s*/, '').slice(0, MAX_LOG_TEXT)
}

function idArg(args: Record<string, unknown> | undefined, name: string): string | null {
  const v = args && typeof args === 'object' ? args[name] : undefined
  return typeof v === 'string' ? v.slice(0, MAX_LOG_TEXT) : null
}

/**
 * The team agent MCP server. Every tool call is wrapped: a thrown error becomes a generic tool
 * error (never the thrown message), and one TeamToolCall row is written per call that reaches the
 * tool (a call the SDK's own argument check rejects never does): key, tool, the agency and client ids
 * from the args, ok, ms and a short error (a fixed category when the text came from the arguments).
 * Never arguments or results.
 * A failed log write never fails the tool.
 */
export function buildTeamMcpServer(ctx: TeamContext, env: { baseUrl: string }): McpServer {
  const server = new McpServer({ name: 'team-agents', version: '1.0.0' })

  const logged = {
    tool: (name: string, description: string, shape: unknown, handler: (...a: unknown[]) => unknown) => {
      const wrapped = async (...a: unknown[]) => {
        const started = Date.now()
        const args = a[0] as Record<string, unknown> | undefined
        let result: ToolResult
        let error: string | null = null
        try {
          result = (await handler(...a)) as ToolResult
          // Text built from the arguments is logged as its fixed category, never as text.
          if (result?.isError) error = logCategoryOf(result) ?? resultErrorText(result)
        } catch (e) {
          // Thrown text may hold internals: the log row says "internal"; the message goes to the server log.
          error = 'internal'
          console.error(`[team-mcp] tool ${name} threw:`, e instanceof Error ? e.message : e)
          result = err(GENERIC_FAILURE)
        }
        try {
          await prisma.teamToolCall.create({
            data: {
              keyId: ctx.key.id,
              tool: name,
              agencyId: idArg(args, 'agencyId'),
              clientAccountId: idArg(args, 'clientId'),
              ok: error === null,
              ms: Date.now() - started,
              error,
            },
          })
        } catch (e) {
          console.error('[team-mcp] tool call log failed:', e instanceof Error ? e.message : e)
        }
        return result
      }
      return (server.tool as (...a: unknown[]) => unknown)(name, description, shape, wrapped)
    },
  } as unknown as AgentToolServer

  registerTeamReadTools(logged, ctx)
  registerTeamWriteTools(logged, ctx)
  registerTeamFileTools(logged, ctx, env)
  return server
}
