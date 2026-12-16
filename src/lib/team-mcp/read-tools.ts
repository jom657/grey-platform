// Team agent MCP read tools (Task 4). Client data only through tenantDb(agencyId) or helpers that
// take agencyId (ESLint bans @/lib/prisma here); every tool calls assertAgency / assertClient first.
import { z } from 'zod'
import { err, ok, type AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import { readClientAiContext } from '@/lib/clients/brain-api'
import { getSubmission, listSubmissions } from '@/lib/intake/submissions'
import { clientDriveRootFor } from '@/lib/platform/client-drive-read'
import { tenantDb } from '@/lib/tenant/db'
import { OUTSIDER_TEXT } from './descriptions'
import { assertAgency, assertClient, findClientsForKey, listAgenciesForKey, type TeamContext } from './context'

const MAX_CLIENTS = 200
/**
 * Never returned, whatever the Brain view holds. `imported` is the view's copy of `legacy` (the old
 * free-form AI context, which may hold anything, logins included).
 */
const NEVER_RETURN = new Set(['credentials', 'legacy', 'imported'])

function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([k]) => !NEVER_RETURN.has(k))
        .map(([k, v]) => [k, stripSecrets(v)]),
    )
  }
  return value
}

const agencyId = z.string().describe('Agency id, from list_agencies')

export function registerTeamReadTools(server: AgentToolServer, ctx: TeamContext): void {
  server.tool(
    'list_agencies',
    "Lists the agencies this key can reach, each with its id and active client count. Every other tool needs an agencyId from here; when you are given a client's name, find_client is the quicker start.",
    {},
    async () => ok(await listAgenciesForKey(ctx)),
  )

  server.tool(
    'find_client',
    "Finds clients by name, website or contact across every agency this key can reach. Use this first when you are given a client's name. Spelling like apostrophes, joes for Joe's and a trailing LLC or Inc doesn't matter. If more than one matches, ask which one; never guess. If nothing matches, try once more with the single most distinctive word. If an agency was named, use list_agencies then list_clients and look through them. Only then say it wasn't found and offer to add it. more: true means the list was cut; narrow the name.",
    { query: z.string().max(200).describe("Part of the client's name, website or contact name") },
    async (args: { query: string }) => {
      const q = args.query.trim()
      if (q.length < 2) return err("Give at least 2 letters of the client's name.")
      return ok(await findClientsForKey(ctx, q))
    },
  )

  server.tool(
    'list_clients',
    "Lists an agency's clients (id, name, website, service area, status), up to 200. Active clients by default; pass status ARCHIVED or ALL, and query to match part of a name. agencyId comes from list_agencies.",
    {
      agencyId,
      query: z.string().max(200).optional().describe('Part of the business name, any case'),
      status: z.enum(['ACTIVE', 'ARCHIVED', 'ALL']).optional().describe('Defaults to ACTIVE'),
    },
    async (args: { agencyId: string; query?: string; status?: 'ACTIVE' | 'ARCHIVED' | 'ALL' }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const status = args.status ?? 'ACTIVE'
      const q = args.query?.trim()
      const rows = await tenantDb(agency.id).clientAccount.findMany({
        where: {
          ...(status === 'ALL' ? {} : { status }),
          ...(q ? { businessName: { contains: q, mode: 'insensitive' as const } } : {}),
        },
        select: { id: true, businessName: true, website: true, serviceArea: true, status: true },
        orderBy: { businessName: 'asc' },
        take: MAX_CLIENTS,
      })
      return ok(
        rows.map((r) => ({ id: r.id, name: r.businessName, website: r.website, serviceArea: r.serviceArea, status: r.status })),
      )
    },
  )

  server.tool(
    'get_client',
    "Returns one client's contact facts, its Brain (the written profile of the business), and whether its Drive folder is set up. agencyId comes from list_agencies, clientId from list_clients.",
    { agencyId, clientId: z.string().describe('Client id, from list_clients') },
    async (args: { agencyId: string; clientId: string }) => {
      const client = await assertClient(ctx, args.agencyId, args.clientId)
      if ('error' in client) return err(client.error)
      const row = await tenantDb(args.agencyId).clientAccount.findFirst({
        where: { id: client.id },
        select: {
          id: true, businessName: true, website: true, contactName: true, contactEmail: true,
          phone: true, address: true, serviceArea: true, status: true,
        },
      })
      if (!row) return err("That client isn't available.")
      const brain = stripSecrets(await readClientAiContext(client.id))
      const driveFolder = await clientDriveRootFor(args.agencyId, client.id).then(
        (root) => (root ? ('ready' as const) : ('not_set_up' as const)),
        () => 'not_set_up' as const,
      )
      return ok({
        facts: {
          id: row.id, name: row.businessName, website: row.website, contactName: row.contactName,
          contactEmail: row.contactEmail, phone: row.phone, address: row.address,
          serviceArea: row.serviceArea, status: row.status,
        },
        brain,
        driveFolder,
      })
    },
  )

  server.tool(
    'list_intake_submissions',
    "Lists an agency's start-form submissions (id, business name, contact, status, date) without their answers; pass status to filter. With no status you get every pending one plus the latest reviewed. agencyId comes from list_agencies.",
    { agencyId, status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional().describe('Only this status; when left out, all pending ones plus the latest reviewed') },
    async (args: { agencyId: string; status?: 'PENDING' | 'APPROVED' | 'REJECTED' }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const rows = await listSubmissions(agency.id, args.status)
      return ok(
        rows.map((r) => ({
          id: r.id, status: r.status, businessName: r.businessName, contactName: r.contactName,
          contactEmail: r.contactEmail, createdAt: r.createdAt, clientAccountId: r.clientAccountId, rejectReason: r.rejectReason,
        })),
      )
    },
  )

  server.tool(
    'get_intake_submission',
    "Returns one start-form submission with all its answers. agencyId comes from list_agencies, id from list_intake_submissions. " + OUTSIDER_TEXT,
    { agencyId, id: z.string().describe('Submission id, from list_intake_submissions') },
    async (args: { agencyId: string; id: string }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const row = await getSubmission(agency.id, args.id)
      return row ? ok(row) : err('Not found.')
    },
  )
}
