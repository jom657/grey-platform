// Every tool group of the team agent MCP. The server (server.ts) registers exactly this list and the
// API docs page (describe.ts) is built from it, so a tool can't exist without being documented.
import type { AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import type { TeamContext } from './context'
import { registerTeamReadTools } from './read-tools'
import { registerTeamResultsTools } from './results-tools'
import { registerTeamWriteTools } from './write-tools'
import { registerTeamTaskTools } from './task-tools'
import { registerTeamAgencyTools } from './agency-tools'
import { registerTeamOnboardingTools } from './onboarding-tools'
import { registerTeamFileTools } from './file-tools'

export type TeamToolGroup = {
  key: string
  title: string
  description: string
  register: (server: AgentToolServer, ctx: TeamContext, env: { baseUrl: string }) => void
}

export const TEAM_TOOL_GROUPS: readonly TeamToolGroup[] = [
  { key: 'read', title: 'Find and read', description: 'Agencies, clients and start form submissions.', register: registerTeamReadTools },
  { key: 'results', title: 'Results', description: "A client's numbers, rankings and past work. Read only.", register: registerTeamResultsTools },
  { key: 'clients', title: 'Client info', description: 'Save what you learn about a client, or add one.', register: registerTeamWriteTools },
  { key: 'tasks', title: 'Tasks', description: "The task board of each client. Agencies can see these.", register: registerTeamTaskTools },
  { key: 'agencies', title: 'Agencies', description: 'Read, set up and describe a whole agency.', register: registerTeamAgencyTools },
  { key: 'onboarding', title: 'Onboarding', description: 'Links, bulk adding, approvals and what is still missing.', register: registerTeamOnboardingTools },
  { key: 'files', title: 'Files and recordings', description: "Uploads, notes and transcripts in the client's Drive folder.", register: registerTeamFileTools },
]
