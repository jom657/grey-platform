// One way to add a client for the team agent MCP: create_client and create_clients both come here, so
// the field rules, the duplicate rule and the write are never copied. The caller has already run
// assertAgency. Texts name fields, never values.
import { z } from 'zod'
import { createClientRecord } from '@/lib/clients/create'
import { portalClientCreateSchema } from '@/lib/clients/portal-schema'
import { findDuplicateClient } from '@/lib/intake/submissions'

// `status` and `agencyId` can never be set through these tools.
export const createSchema = portalClientCreateSchema.omit({ status: true })

export type TeamClientResult =
  | { status: 'created'; clientId: string; name: string }
  | { status: 'duplicate'; clientId: string; name: string }
  | { status: 'invalid'; reason: string; category?: 'unknown_fields' }

/** Field names only, never the submitted values. */
export function badFields(error: z.ZodError): string {
  const names = [...new Set(error.issues.map((i) => i.path.join('.') || 'fields'))]
  return `Invalid fields: ${names.join(', ')}`
}

export async function createTeamClient(
  agencyId: string,
  fields: Record<string, unknown>,
  opts: { force?: boolean } = {},
): Promise<TeamClientResult> {
  const known = new Set(Object.keys(createSchema.shape))
  const unknown = Object.keys(fields).filter((k) => !known.has(k))
  if (unknown.length > 0) return { status: 'invalid', reason: `Unknown fields: ${unknown.join(', ')}`, category: 'unknown_fields' }
  const parsed = createSchema.safeParse(fields)
  if (!parsed.success) return { status: 'invalid', reason: badFields(parsed.error) }
  if (!opts.force) {
    const dup = await findDuplicateClient(agencyId, { website: parsed.data.website, businessName: parsed.data.businessName })
    if (dup) return { status: 'duplicate', clientId: dup.clientAccountId, name: dup.name }
  }
  const row = await createClientRecord({ ...parsed.data, agencyId }, { syncMagnet: false })
  return { status: 'created', clientId: row.id, name: row.businessName }
}

export function duplicateText(d: { name: string; clientId: string }): string {
  return `This looks like ${d.name} (${d.clientId}). Pass force: true to create it anyway.`
}
