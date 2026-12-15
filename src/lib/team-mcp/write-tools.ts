// Team agent MCP write tools (Task 5). Client data only through tenantDb(agencyId) or helpers that
// take agencyId (ESLint bans @/lib/prisma here); every tool calls assertAgency / assertClient first.
import { z } from 'zod'
import { err, ok, type AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import { BrainApiError, SECTION_MAX_CHARS, updateClientAiContextSections } from '@/lib/clients/brain-api'
import { createClientRecord } from '@/lib/clients/create'
import { portalClientCreateSchema, portalClientPatchSchema } from '@/lib/clients/portal-schema'
import { applyClientAccountPatch } from '@/lib/clients/update'
import { findDuplicateClient } from '@/lib/intake/submissions'
import { assertAgency, assertClient, type TeamContext } from './context'
import { withLogCategory } from './log-category'

// `status` and `agencyId` can never be set through these tools.
const detailsSchema = portalClientPatchSchema.omit({ status: true })
const createSchema = portalClientCreateSchema.omit({ status: true })

const brainShape = {
  section: z.string().min(1).max(80).describe('Section key or label, e.g. voiceTone, or a custom section name'),
  mode: z.enum(['replace', 'append']),
  content: z.string().min(1).max(SECTION_MAX_CHARS),
}
const brainSchema = z.object(brainShape)

const agencyId = z.string().describe('Agency id, from list_agencies')

function unknownKeys(fields: Record<string, unknown>, allowed: object): string[] {
  const known = new Set(Object.keys(allowed))
  return Object.keys(fields).filter((k) => !known.has(k))
}

/** brain-api's texts name the /api/mcp read tool; here the Brain is read with get_client. */
function brainErrorText(message: string): string {
  return message.replace(/\bget_client_ai_context\b/g, 'get_client')
}

/** Field names only, never the submitted values. */
function badFields(error: z.ZodError): string {
  const names = [...new Set(error.issues.map((i) => i.path.join('.') || 'fields'))]
  return `Invalid fields: ${names.join(', ')}`
}

export function registerTeamWriteTools(server: AgentToolServer, ctx: TeamContext): void {
  server.tool(
    'update_client_brain',
    "Edits one section of a client's Brain (the written profile of the business). Use this for what was learned about the business: services, voice, audience, keywords. agencyId comes from list_agencies, clientId from list_clients; pass expectedUpdatedAt from get_client to avoid overwriting a newer edit.",
    {
      agencyId,
      clientId: z.string().describe('Client id, from list_clients'),
      ...brainShape,
      expectedUpdatedAt: z.string().optional().describe('The Brain updatedAt you last read'),
    },
    async (args: {
      agencyId: string
      clientId: string
      section: string
      mode: 'replace' | 'append'
      content: string
      expectedUpdatedAt?: string
    }) => {
      const client = await assertClient(ctx, args.agencyId, args.clientId)
      if ('error' in client) return err(client.error)
      // The SDK validates too; this keeps a bad call a plain tool error that never echoes the content.
      const edit = brainSchema.safeParse({ section: args.section, mode: args.mode, content: args.content })
      if (!edit.success) return err(badFields(edit.error))
      try {
        const result = await updateClientAiContextSections(
          client.id,
          [edit.data],
          { expectedUpdatedAt: args.expectedUpdatedAt, by: 'Platform team', source: 'agent' },
        )
        return ok({ changed: result.changed, updatedAt: result.updatedAt })
      } catch (e) {
        // The text may quote the content (a list entry), so the log keeps only the category.
        if (e instanceof BrainApiError) return withLogCategory(err(brainErrorText(e.message)), 'brain_refused')
        throw e
      }
    },
  )

  server.tool(
    'update_client_details',
    "Updates a client's contact facts: businessName, website, contactName, contactEmail, phone, address, serviceArea. Use it only for contact facts; what was learned about the business belongs in update_client_brain. Status cannot be changed here.",
    {
      agencyId,
      clientId: z.string().describe('Client id, from list_clients'),
      fields: z.record(z.string(), z.unknown()).describe('Only the fields to change'),
    },
    async (args: { agencyId: string; clientId: string; fields: Record<string, unknown> }) => {
      const client = await assertClient(ctx, args.agencyId, args.clientId)
      if ('error' in client) return err(client.error)
      const unknown = unknownKeys(args.fields, detailsSchema.shape)
      if (unknown.length > 0) return withLogCategory(err(`Unknown fields: ${unknown.join(', ')}`), 'unknown_fields')
      const parsed = detailsSchema.safeParse(args.fields)
      if (!parsed.success) return err(badFields(parsed.error))
      const row = await applyClientAccountPatch(client.id, parsed.data, { syncMagnet: false, cascadeProjects: false })
      return ok({ id: row.id, name: row.businessName })
    },
  )

  server.tool(
    'create_client',
    "Creates a client in an agency from its contact facts (businessName is required). Nothing is emailed and no project is created. If it looks like an existing client the call stops; pass force: true to create it anyway.",
    {
      agencyId,
      fields: z.record(z.string(), z.unknown()).describe('businessName plus any of website, contactName, contactEmail, phone, address, serviceArea'),
      force: z.boolean().optional().describe('Create even if it looks like an existing client'),
    },
    async (args: { agencyId: string; fields: Record<string, unknown>; force?: boolean }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const unknown = unknownKeys(args.fields, createSchema.shape)
      if (unknown.length > 0) return withLogCategory(err(`Unknown fields: ${unknown.join(', ')}`), 'unknown_fields')
      const parsed = createSchema.safeParse(args.fields)
      if (!parsed.success) return err(badFields(parsed.error))
      if (!args.force) {
        const dup = await findDuplicateClient(agency.id, { website: parsed.data.website, businessName: parsed.data.businessName })
        if (dup) {
          return withLogCategory(
            err(`This looks like ${dup.name} (${dup.clientAccountId}). Pass force: true to create it anyway.`),
            'duplicate_client',
          )
        }
      }
      const row = await createClientRecord({ ...parsed.data, agencyId: agency.id }, { syncMagnet: false })
      return ok({ id: row.id, name: row.businessName })
    },
  )
}
