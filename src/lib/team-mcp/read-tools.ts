// Team agent MCP read tools (Task 4). Client data only through tenantDb(agencyId) or helpers that
// take agencyId (ESLint bans @/lib/prisma here); every tool calls assertAgency / assertClient first.
import type { AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import type { TeamContext } from './context'

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- filled in by Task 4
export function registerTeamReadTools(server: AgentToolServer, ctx: TeamContext): void {}
