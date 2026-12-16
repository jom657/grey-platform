// Team agent MCP onboarding tools (Task 5): the two links that start an agency's setup. The links
// carry secrets: they go in the tool result only, never in a log, an error or a thrown message
// (server.ts logs no arguments or results). Task 6 adds the client tools here.
import { z } from 'zod'
import { err, ok, type AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import { createReportingSignInLink, signInLinkUrl } from '@/lib/agencies/sign-in-links'
import { hasIntakeLink, rotateIntakeLink } from '@/lib/intake/links'
import { platformGoogleClient } from '@/lib/platform/google'
import { assertAgency, keyActor, type TeamContext } from './context'

const START_FORM_EXISTS =
  "This agency already has a start form link, and it can't be shown again. Pass replace: true to make a new one; the old link stops working."

export function registerTeamOnboardingTools(server: AgentToolServer, ctx: TeamContext): void {
  server.tool(
    'create_agency_sign_in_link',
    "Makes a one-time link the agency opens to connect its Google login (Analytics and Search Console) itself, without a platform login. Send it to the agency owner. It works once, lasts 7 days, and a new link cancels any earlier one for this agency.",
    { agencyId: z.string().describe('Agency id, from list_agencies') },
    async (args: { agencyId: string }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const actor = await keyActor(ctx)
      if ('error' in actor) return err(actor.error)
      if (!platformGoogleClient()) return err("Google sign-in isn't set up in this environment")
      const { token, expiresAt } = await createReportingSignInLink({ agencyId: agency.id, createdById: actor.userId })
      return ok({
        url: signInLinkUrl(token),
        expiresAt: expiresAt.toISOString(),
        note: 'This link works once, lasts 7 days, and cancels any earlier link for this agency. It can not be shown again.',
      })
    },
  )

  server.tool(
    'get_start_form_link',
    "Gives the link where an agency's customers fill in the start form. The link can only be shown when it is made, so if the agency already has one, pass replace: true to make a new link (the old one stops working).",
    {
      agencyId: z.string().describe('Agency id, from list_agencies'),
      replace: z.boolean().optional().describe('Make a new link even if one exists; the old link stops working'),
    },
    async (args: { agencyId: string; replace?: boolean }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      if (!args.replace && (await hasIntakeLink(agency.id))) return err(START_FORM_EXISTS)
      const { url } = await rotateIntakeLink(agency.id)
      return ok({ url })
    },
  )
}
