// Team agent MCP agency tools (Tasks 4 and 5): read an agency, feed its playbook, create one.
// Every tool calls assertAgency first; raw prisma lives in agencies.ts.
import { z } from 'zod'
import { NO_SECRETS } from './descriptions'
import { err, ok, type AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import { editPlaybookSection, PLAYBOOK_SECTION_MAX, PLAYBOOK_SECTIONS } from '@/lib/agencies/playbook'
import { assertAgency, TEAM_AGENCY_REFUSAL, type TeamContext } from './context'
import { readAgencyForTeam } from './agencies'
import { createAgencyRecord } from '@/lib/agencies/create'
import { withLogCategory } from './log-category'

const ACTOR = 'Platform team'
const CONFLICT = 'Someone else just changed this. Read it again with get_agency and retry.'

const NEEDS_READ = "Read the agency with get_agency first and pass its playbook's updatedAt as expectedUpdatedAt."

const NEXT_STEPS = [
  'Add the reply-to address in Settings',
  'Invite the agency owner in Settings',
  'Connect their Google login',
  'Add their clients',
]

const agencyId = z.string().describe('Agency id, from list_agencies')

export function registerTeamAgencyTools(server: AgentToolServer, ctx: TeamContext): void {
  server.tool(
    'get_agency',
    "Reads one agency: its names, report and reply-to email, switched-on features, whether it has a client start-form link, and its playbook (about the agency, house voice, rules, deliverable format, never do) that every agent run for its clients follows, and playbookUpdatedAt, the value update_agency_info needs.",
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
    "Saves what you were told about an agency as a whole: who they are, how they like work done, rules for all their clients. It applies to every client of that agency. The agency can read it, so never add private remarks. " + NO_SECRETS + " For one client, use update_client_brain instead. Replacing a section that already has text needs expectedUpdatedAt: read the agency with get_agency first and pass playbookUpdatedAt (a value of none if it says none). If someone edited the playbook since, the call is refused and nothing is written. Appending, and replacing an empty section, work without it.",
    {
      agencyId,
      section: z.enum(PLAYBOOK_SECTIONS).describe('about = who the agency is; voice; rules; deliverableFormat; neverDo'),
      mode: z.enum(['replace', 'append']).describe('append adds to what is there; replace overwrites the section'),
      content: z.string().trim().min(1).max(PLAYBOOK_SECTION_MAX).describe('The text to save; the agency can read it'),
      expectedUpdatedAt: z.string().optional().describe("get_agency's playbookUpdatedAt"),
    },
    async (args: { agencyId: string; section: (typeof PLAYBOOK_SECTIONS)[number]; mode: 'replace' | 'append'; content: string; expectedUpdatedAt?: string }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const res = await editPlaybookSection(agency.id, args.section, args.mode, args.content.trim(), ACTOR, args.expectedUpdatedAt)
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
      if (res.reason === 'needs_read') return err(NEEDS_READ)
      return err(CONFLICT)
    },
  )

  server.tool(
    'create_agency',
    "Creates a new agency (a white-label agency with the default features). It sets no reply-to address, sends no email and invites nobody; the result lists what to do next. Only a key that covers every agency can use it.",
    {
      name: z.string().trim().min(1).max(120).describe('The agency\'s name'),
      brandName: z.string().trim().max(120).optional().describe('Name clients see; defaults to the agency name'),
      reportEmail: z.string().trim().email().max(200).optional().describe('Where the agency gets its reports'),
    },
    async (args: { name: string; brandName?: string; reportEmail?: string }) => {
      if (ctx.key.agencyIds.length > 0) return err("This key can't create agencies.")
      const name = args.name.trim()
      const res = await createAgencyRecord({ name, brandName: args.brandName, reportEmail: args.reportEmail })
      if (!res.ok) return err(res.error)
      return ok({ id: res.id, name, next: NEXT_STEPS })
    },
  )
}
