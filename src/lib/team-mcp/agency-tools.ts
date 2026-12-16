// Team agent MCP agency tools (Task 4): read an agency and feed its playbook. Task 5 adds create_agency here.
// Every tool calls assertAgency first; raw prisma lives in agencies.ts.
import { z } from 'zod'
import { err, ok, type AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import { editPlaybookSection, PLAYBOOK_SECTION_MAX, PLAYBOOK_SECTIONS } from '@/lib/agencies/playbook'
import { assertAgency, TEAM_AGENCY_REFUSAL, type TeamContext } from './context'
import { readAgencyForTeam } from './agencies'
import { withLogCategory } from './log-category'

const ACTOR = 'Platform team'
const CONFLICT = 'Someone else just changed this. Read it again with get_agency and retry.'

const agencyId = z.string().describe('Agency id, from list_agencies')

export function registerTeamAgencyTools(server: AgentToolServer, ctx: TeamContext): void {
  server.tool(
    'get_agency',
    "Reads one agency: its names, report and reply-to email, switched-on features, whether it has a client start-form link, and its playbook (about the agency, house voice, rules, deliverable format, never do) that every agent run for its clients follows.",
    { agencyId },
    async (args: { agencyId: string }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const view = await readAgencyForTeam(agency.id)
      if (!view) return err(TEAM_AGENCY_REFUSAL)
      return ok(view)
    },
  )

  server.tool(
    'update_agency_info',
    "Saves what you were told about an agency as a whole: who they are, how they like work done, rules for all their clients. It applies to every client of that agency. The agency can read it, so never add private remarks. For one client, use update_client_brain instead.",
    {
      agencyId,
      section: z.enum(PLAYBOOK_SECTIONS).describe('about = who the agency is; voice; rules; deliverableFormat; neverDo'),
      mode: z.enum(['replace', 'append']).describe('append adds to what is there; replace overwrites the section'),
      content: z.string().trim().min(1).max(PLAYBOOK_SECTION_MAX),
    },
    async (args: { agencyId: string; section: (typeof PLAYBOOK_SECTIONS)[number]; mode: 'replace' | 'append'; content: string }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const res = await editPlaybookSection(agency.id, args.section, args.mode, args.content.trim(), ACTOR)
      if (res.ok) return ok({ section: args.section, mode: args.mode, length: res.length, updatedAt: res.updatedAt })
      if (res.reason === 'too_long') {
        return withLogCategory(
          err(
            `That section can hold ${PLAYBOOK_SECTION_MAX.toLocaleString('en-US')} characters; this would make it ${res.length.toLocaleString('en-US')}. Shorten it or replace the section.`,
          ),
          'playbook_refused',
        )
      }
      if (res.reason === 'not_found') return err(TEAM_AGENCY_REFUSAL)
      return err(CONFLICT)
    },
  )
}
