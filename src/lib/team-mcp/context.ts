// Scope helpers for the team agent MCP (`/api/team-mcp`). Every tool calls one of these first.
// A key may be limited to some agencies (`agencyIds`; empty = every agency). An agency the key
// isn't allowed and an agency that doesn't exist get the same text, and so do a missing client and
// another agency's client, so ids can't be probed.
// Raw prisma here only for the platform-only `Agency` row; client reads go through tenantDb.
import prisma from '@/lib/prisma'
import { tenantDb } from '@/lib/tenant/db'
import type { TeamKey } from './keys'

export const TEAM_CLIENT_REFUSAL = "That client isn't available."
export const TEAM_AGENCY_REFUSAL = "That agency isn't available to this key."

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
): Promise<{ id: string; name: string } | { error: string }> {
  if (!isId(agencyId) || !agencyAllowed(ctx, agencyId)) return { error: TEAM_AGENCY_REFUSAL }
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true, name: true } })
  return agency ? { id: agency.id, name: agency.name } : { error: TEAM_AGENCY_REFUSAL }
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
