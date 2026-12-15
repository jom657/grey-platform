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
