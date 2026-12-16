// Scope helpers for the team agent MCP (`/api/team-mcp`). Every tool calls one of these first.
// A key may be limited to some agencies (`agencyIds`; empty = every agency). An agency the key
// isn't allowed and an agency that doesn't exist get the same text, and so do a missing client and
// another agency's client, so ids can't be probed.
// Raw prisma here only for the platform-only `Agency` row; client reads go through tenantDb.
import prisma from '@/lib/prisma'
import { tenantDb } from '@/lib/tenant/db'
import { teamMayConnectReportingLogin } from '@/lib/agency-workspace/team-access'
import type { TeamKey } from './keys'

export const TEAM_CLIENT_REFUSAL = "That client isn't available."
export const TEAM_AGENCY_REFUSAL = "That agency isn't available to this key."

export const TEAM_ACTOR_REFUSAL = 'The person who made this key can no longer act on the platform. Make a new key.'

export type TeamContext = { key: TeamKey }

function isId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0
}

/** The key covers this agency: its list is empty (every agency) or names it. */
export function agencyAllowed(ctx: TeamContext, agencyId: string): boolean {
  return ctx.key.agencyIds.length === 0 || ctx.key.agencyIds.includes(agencyId)
}

/** The agency, when the key covers it and it exists; otherwise TEAM_AGENCY_REFUSAL. */
export async function assertAgency(
  ctx: TeamContext,
  agencyId: string,
): Promise<{ id: string; name: string; kind: string } | { error: string }> {
  if (!isId(agencyId) || !agencyAllowed(ctx, agencyId)) return { error: TEAM_AGENCY_REFUSAL }
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true, name: true, kind: true } })
  return agency ? { id: agency.id, name: agency.name, kind: agency.kind } : { error: TEAM_AGENCY_REFUSAL }
}

/** The client, when the agency passes `assertAgency` and the client is that agency's; otherwise a refusal. */
export async function assertClient(
  ctx: TeamContext,
  agencyId: string,
  clientAccountId: string,
): Promise<{ id: string } | { error: string }> {
  if (!isId(agencyId) || !agencyAllowed(ctx, agencyId)) return { error: TEAM_AGENCY_REFUSAL }
  if (!isId(clientAccountId)) return { error: TEAM_CLIENT_REFUSAL }
  const agency = await assertAgency(ctx, agencyId)
  if ('error' in agency) return agency
  const client = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } })
  return client ? { id: client.id } : { error: TEAM_CLIENT_REFUSAL }
}

/** The agencies this key covers (all of them when its list is empty), each with its active-client count. */
export async function listAgenciesForKey(ctx: TeamContext): Promise<{ id: string; name: string; clients: number }[]> {
  const ids = ctx.key.agencyIds
  const agencies = await prisma.agency.findMany({
    where: ids.length > 0 ? { id: { in: ids } } : undefined,
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  })
  if (agencies.length === 0) return []
  const counts = await prisma.clientAccount.groupBy({
    by: ['agencyId'],
    where: { agencyId: { in: agencies.map((a) => a.id) }, status: 'ACTIVE' },
    _count: { _all: true },
  })
  const byAgency = new Map(counts.map((c) => [c.agencyId, c._count._all]))
  return agencies.map((a) => ({ id: a.id, name: a.name, clients: byAgency.get(a.id) ?? 0 }))
}

export type FoundClient = {
  clientId: string
  name: string
  website: string | null
  status: string
  agencyId: string
  agencyName: string
}

const MAX_FOUND = 20
const MAX_WORDS = 8
const COMPANY_SUFFIXES = new Set(['llc', 'inc', 'ltd', 'co', 'corp', 'company'])

/** The spellings of one typed word that should find the same name: "joes" finds "Joe's" and "Joe\u2019s", and "Joe's" finds "Joes". */
function wordVariants(word: string): string[] {
  const lower = word.toLowerCase()
  if (/['\u2019]/.test(lower)) {
    const base = lower.replace(/['\u2019]/g, '')
    return [...new Set([lower.replace(/\u2019/g, "'"), lower.replace(/'/g, '\u2019'), base].filter(Boolean))]
  }
  if (lower.length >= 3 && lower.endsWith('s')) {
    const stem = lower.slice(0, -1)
    return [lower, `${stem}'s`, `${stem}\u2019s`]
  }
  return [lower]
}

/** At most 8 words, apostrophes unified, company suffixes (llc, inc, ltd, co, corp, company) dropped while another word remains. */
function queryWords(query: string): string[] {
  const words = query.split(/\s+/).filter(Boolean).slice(0, MAX_WORDS).map((w) => w.toLowerCase())
  const bare = (w: string) => w.replace(/\.+$/, '')
  const kept = words.filter((w) => !COMPANY_SUFFIXES.has(bare(w)))
  return kept.length > 0 ? kept : words.map(bare).filter(Boolean)
}

/**
 * Clients matching every word of `query` (in name, website or contact name) across the agencies this
 * key covers, active first. One row per client with its own agency, so the same name in two agencies
 * comes back twice. Typing differences don't matter: either apostrophe, "joes" for "Joe's", a trailing
 * "LLC"/"Inc". At most 8 words are used. It asks for one row more than the limit so `more` says whether
 * the list was cut. The caller trims and length-checks the query.
 */
export async function findClientsForKey(ctx: TeamContext, query: string): Promise<{ clients: FoundClient[]; more: boolean }> {
  const ids = ctx.key.agencyIds
  const words = queryWords(query)
  const has = (field: 'businessName' | 'website' | 'contactName', word: string) => ({
    [field]: { contains: word, mode: 'insensitive' as const },
  })
  const rows = await prisma.clientAccount.findMany({
    where: {
      ...(ids.length > 0 ? { agencyId: { in: ids } } : {}),
      AND: words.map((w) => ({
        OR: wordVariants(w).flatMap((v) => [has('businessName', v), has('website', v), has('contactName', v)]),
      })),
    },
    select: { id: true, businessName: true, website: true, status: true, agencyId: true, agency: { select: { name: true } } },
    orderBy: [{ status: 'asc' }, { businessName: 'asc' }],
    take: MAX_FOUND + 1,
  })
  return {
    clients: rows.slice(0, MAX_FOUND).map((r) => ({
      clientId: r.id,
      name: r.businessName,
      website: r.website,
      status: r.status,
      agencyId: r.agencyId,
      agencyName: r.agency.name,
    })),
    more: rows.length > MAX_FOUND,
  }
}

/** The person who made the key, when they are still an active ADMIN or MANAGER; otherwise TEAM_ACTOR_REFUSAL. */
export async function keyActor(ctx: TeamContext): Promise<{ userId: string } | { error: string }> {
  const userId = ctx.key.createdById
  return (await teamMayConnectReportingLogin(userId)) ? { userId } : { error: TEAM_ACTOR_REFUSAL }
}
