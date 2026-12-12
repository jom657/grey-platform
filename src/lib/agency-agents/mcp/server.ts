import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import prisma from '@/lib/prisma'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '@/lib/agency-agents/run-context'
import { err, type AgentToolServer } from './tool-kit'
import { registerAgentClientTools } from './client-tools'
import { registerAgentDataTools } from './data-tools'
import { registerAgentDriveTools } from './drive-tools'
import { registerAgentGoogleTools } from './google-tools'
import { registerAgentAdsTools } from './ads-tools'
import { registerAgentImageTools } from './image-tools'
import { registerAgentKeywordTools } from './keyword-tools'
import { registerAgentProposeTools } from './propose-tools'
import { registerAgentActionTools } from './action-tools'

const GENERIC_FAILURE = 'Something went wrong running this tool. Try again.'

type ToolResult = { content?: { type: string; text?: string }[]; isError?: boolean }

function resultErrorText(r: ToolResult): string {
  const text = r.content?.find((c) => c.type === 'text')?.text ?? ''
  return text.replace(/^Error:\s*/, '').slice(0, 500)
}

/**
 * The agent MCP server. Every tool call is wrapped: a thrown error becomes a
 * generic tool error (never the thrown message), and one AgentToolCall row is
 * written per call (never args or results). A failed log write never fails the tool.
 */
export function buildAgentMcpServer(ctx: RunContext): McpServer {
  const server = new McpServer({ name: 'agency-agents', version: '1.0.0' })

  const logged = {
    tool: (name: string, description: string, shape: unknown, handler: (...a: unknown[]) => unknown) => {
      const wrapped = async (...a: unknown[]) => {
        const started = Date.now()
        const args = a[0] as Record<string, unknown> | undefined
        let result: ToolResult
        let error: string | null = null
        try {
          result = (await handler(...a)) as ToolResult
          if (result?.isError) error = resultErrorText(result)
        } catch (e) {
          // Thrown text may hold internals: only the error name is stored; the message goes to the server log.
          error = 'Unhandled error: ' + (e instanceof Error ? e.name : 'unknown')
          console.error(`[agent-mcp] tool ${name} threw:`, e instanceof Error ? e.message : e)
          result = err(GENERIC_FAILURE)
        }
        try {
          const argClient = args && typeof args === 'object' ? args.clientAccountId : undefined
          await prisma.agentToolCall.create({
            data: {
              agencyId: ctx.token.agencyId,
              // A refused probe never logs the foreign id the agent supplied.
              clientAccountId:
                error === CLIENT_SCOPE_REFUSAL
                  ? ctx.token.clientAccountId
                  : typeof argClient === 'string'
                    ? argClient
                    : ctx.token.clientAccountId,
              chatId: ctx.token.chatId,
              agentKey: ctx.token.agentKey,
              tool: name,
              ok: error === null,
              ms: Date.now() - started,
              error,
            },
          })
        } catch (e) {
          console.error('[agent-mcp] tool call log failed:', e instanceof Error ? e.message : e)
        }
        return result
      }
      return (server.tool as (...a: unknown[]) => unknown)(name, description, shape, wrapped)
    },
  } as unknown as AgentToolServer

  registerAgentClientTools(logged, ctx)
  registerAgentDataTools(logged, ctx)
  registerAgentGoogleTools(logged, ctx)
  registerAgentAdsTools(logged, ctx)
  registerAgentDriveTools(logged, ctx)
  registerAgentKeywordTools(logged, ctx)
  registerAgentImageTools(logged, ctx)
  registerAgentProposeTools(logged, ctx)
  registerAgentActionTools(logged, ctx)
  return server
}
