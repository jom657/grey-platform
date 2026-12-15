// Team agent MCP file tools (Task 6). Client data only through tenantDb(agencyId) or helpers that
// take agencyId (ESLint bans @/lib/prisma here); every tool calls assertAgency / assertClient first.
// `env.baseUrl` is the app's public URL (never taken from the request).
import type { AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import type { TeamContext } from './context'

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- filled in by Task 6
export function registerTeamFileTools(server: AgentToolServer, ctx: TeamContext, env: { baseUrl: string }): void {}
