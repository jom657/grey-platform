import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

/** Same result shapes as the `/api/mcp` route. */
export function ok(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] }
}
export function err(message: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true }
}

export type AgentToolServer = Pick<McpServer, 'tool'>
