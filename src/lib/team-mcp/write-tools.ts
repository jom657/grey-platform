// Team agent MCP write tools (Task 5). Client data only through tenantDb(agencyId) or helpers that
// take agencyId (ESLint bans @/lib/prisma here); every tool calls assertAgency / assertClient first.
import type { AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import type { TeamContext } from './context'

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- filled in by Task 5
export function registerTeamWriteTools(server: AgentToolServer, ctx: TeamContext): void {}
