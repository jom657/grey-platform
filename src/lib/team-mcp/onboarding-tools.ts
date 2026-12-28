// Team agent MCP onboarding tools (Task 5): the two links that start an agency's setup. The links
// carry secrets: they go in the tool result only, never in a log, an error or a thrown message
// (server.ts logs no arguments or results). Task 6 adds the client tools: nothing here emails anyone.
import { z } from 'zod'
import { err, ok, type AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import { createReportingSignInLink, signInLinkUrl } from '@/lib/agencies/sign-in-links'
import { currentIntakeLink, rotateIntakeLink } from '@/lib/intake/links'
import { platformGoogleClient } from '@/lib/platform/google'
import { approveSubmission } from '@/lib/intake/submissions'
import { buildAccessPanel } from '@/lib/client-access/panel'
import { agencyChecklists, onboardingMatrix, REQUIRED_SERVICES, type OnboardingService } from '@/lib/platform-health/onboarding'
import { tenantDb } from '@/lib/tenant/db'
import { assertAgency, assertClient, keyActor, type TeamContext } from './context'
import { withLogCategory } from './log-category'
import { createTeamClient, duplicateText } from './new-client'

const ACTOR = 'Platform team'
const MAX_ROWS = 50
const MAX_INCOMPLETE = 100
const ROW_FAILED = "Couldn't be created. Try this one again."
const ALREADY_REVIEWED = 'That submission was already reviewed.'

const SERVICE_LABEL: Record<OnboardingService, string> = {
  GOOGLE_GBP: 'Business Profile',
  GOOGLE_GSC: 'Search Console',
  GOOGLE_GA: 'Google Analytics',
  WEBSITE: 'Website',
  DRIVE: 'Drive folder',
  GOOGLE_ADS: 'Google Ads',
  LSA: 'Local Services Ads',
}

type CreateRow = { row: number; name: string; status: 'created' | 'duplicate' | 'invalid' | 'failed'; clientId?: string; reason?: string }

/** The name for a result row: the businessName text when there is one, never another field. */
function rowName(fields: Record<string, unknown>): string {
  return typeof fields.businessName === 'string' ? fields.businessName.slice(0, 255) : ''
}

/** A Prisma code (P2002) or the error's class name; never its message, stack or any value. */
function errorKind(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code
  if (typeof code === 'string' && /^P\d{4}$/.test(code)) return code
  return e instanceof Error && /^\w{1,60}$/.test(e.name) ? e.name : 'Error'
}

const ARCHIVED = "That client is archived, so its access link wouldn't work."

const START_FORM_EXISTS =
  "This agency already has a start form link, and it was made before links could be shown again. Pass replace: true to make a new one; the old link stops working."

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
    "Gives the link where an agency's customers fill in the start form. Returns the agency's link, and makes one if it has none. Pass replace: true only to cancel the old link and make a new one.",
    {
      agencyId: z.string().describe('Agency id, from list_agencies'),
      replace: z.boolean().optional().describe('Make a new link even if one exists; the old link stops working'),
    },
    async (args: { agencyId: string; replace?: boolean }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      if (!args.replace) {
        const link = await currentIntakeLink(agency.id)
        if (link) return link.url ? ok({ url: link.url }) : err(START_FORM_EXISTS)
      }
      const { url } = await rotateIntakeLink(agency.id)
      return ok({ url })
    },
  )

  server.tool(
    'create_clients',
    "Adds up to 50 clients to one agency from a list. Read the list back and get a yes first. Nothing is emailed. Duplicates are skipped and reported.",
    {
      agencyId: z.string().describe('Agency id, from list_agencies'),
      clients: z
        .array(z.record(z.string(), z.unknown()))
        .min(1)
        .max(MAX_ROWS)
        .describe('One object per client: businessName plus any of website, contactName, contactEmail, phone, address, serviceArea'),
    },
    async (args: { agencyId: string; clients: Record<string, unknown>[] }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const rows: CreateRow[] = []
      // One at a time, so a repeat inside the list is caught by the duplicate rule.
      for (const [i, fields] of args.clients.entries()) {
        const row = i + 1
        const name = rowName(fields ?? {})
        try {
          const res = await createTeamClient(agency.id, fields ?? {})
          if (res.status === 'created') rows.push({ row, name, status: 'created', clientId: res.clientId })
          else if (res.status === 'duplicate') rows.push({ row, name, status: 'duplicate', clientId: res.clientId })
          else rows.push({ row, name, status: 'invalid', reason: res.reason })
        } catch (e) {
          // The error's name or Prisma code only: its message may quote the row's values.
          console.error(`[team-mcp] create_clients row failed: agency ${agency.id} row ${row} ${errorKind(e)}`)
          rows.push({ row, name, status: 'failed', reason: ROW_FAILED })
        }
      }
      const created = rows.filter((r) => r.status === 'created').length
      return ok({ created, skipped: rows.length - created, rows })
    },
  )

  server.tool(
    'approve_intake_submission',
    "Approves a pending start-form submission: it becomes a client in the agency, the same as approving it in the agency's portal. Nothing is emailed to the client. If it looks like an existing client the call stops; pass force: true to create it anyway.",
    {
      agencyId: z.string().describe('Agency id, from list_agencies'),
      id: z.string().describe('Submission id, from list_intake_submissions'),
      force: z.boolean().optional().describe('Create even if it looks like an existing client'),
    },
    async (args: { agencyId: string; id: string; force?: boolean }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const actor = await keyActor(ctx)
      if ('error' in actor) return err(actor.error)
      const res = await approveSubmission(agency.id, String(args.id), { userId: actor.userId, name: ACTOR }, { force: args.force === true })
      if (res.ok) return ok({ clientId: res.clientAccountId })
      if ('duplicate' in res) {
        return withLogCategory(err(duplicateText({ name: res.duplicate.name, clientId: res.duplicate.clientAccountId })), 'duplicate_client')
      }
      return err(res.error === 'not_found' ? 'Not found.' : ALREADY_REVIEWED)
    },
  )

  server.tool(
    'get_client_access_link',
    "Gives the link a client opens to grant access (Business Profile, Search Console, Analytics and so on), with how many steps are done. The link is returned here only: send it to the client yourself, nothing is emailed. If the client already has a link it is returned as it is.",
    {
      agencyId: z.string().describe('Agency id, from list_agencies'),
      clientId: z.string().describe('Client id, from list_clients'),
    },
    async (args: { agencyId: string; clientId: string }) => {
      const client = await assertClient(ctx, args.agencyId, args.clientId)
      if ('error' in client) return err(client.error)
      const actor = await keyActor(ctx)
      if ('error' in actor) return err(actor.error)
      const row = await tenantDb(args.agencyId).clientAccount.findFirst({ where: { id: client.id }, select: { status: true } })
      if (row?.status === 'ARCHIVED') return err(ARCHIVED)
      // Reuses the open link; only makes one when there is none.
      const panel = await buildAccessPanel(args.agencyId, client.id, { issueAs: actor.userId })
      if (!panel.link) return err("A link couldn't be made. Try again.")
      return ok({
        url: panel.link.url,
        done: panel.summary.done,
        offered: panel.summary.offered,
        items: panel.items.map((i) => ({ title: i.title, state: i.state })),
      })
    },
  )

  server.tool(
    'get_onboarding_status',
    "Shows how far an agency's setup has got (brand, reply-to, owner, logins, analytics) and which active clients still miss a required connection (Business Profile, Search Console, Google Analytics, Website, Drive folder). Lists at most 100 incomplete clients.",
    { agencyId: z.string().describe('Agency id, from list_agencies') },
    async (args: { agencyId: string }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const [checklists, matrix] = await Promise.all([
        agencyChecklists({ agencyId: agency.id }),
        onboardingMatrix({ agencyId: agency.id }),
      ])
      const clients = matrix[0]?.clients ?? []
      const incomplete = clients
        .filter((c) => !c.complete)
        .slice(0, MAX_INCOMPLETE)
        .map((c) => ({
          clientId: c.id,
          name: c.name,
          missing: REQUIRED_SERVICES.filter((s) => c.cells[s] !== 'CONNECTED').map((s) => ({ service: SERVICE_LABEL[s], state: c.cells[s] })),
        }))
      return ok({
        agency: (checklists[0]?.items ?? []).map((i) => ({ label: i.label, ok: i.ok, detail: i.detail })),
        clients: { total: clients.length, complete: clients.filter((c) => c.complete).length, incomplete },
      })
    },
  )
}
