import { z } from 'zod'
import { tenantDb } from '@/lib/tenant/db'
import { BRAIN_LISTS, BRAIN_SECTIONS, clientBrainSchema } from '@/lib/clients/brain'
import { readAgencyPlaybook } from '@/lib/agencies/playbook'
import { AGENT_BRAIN_SECTIONS, buildAgentContext, missingForAgent, type ClientFacts } from '@/lib/agency-agents/brain-profile'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { err, ok, type AgentToolServer } from './tool-kit'

const MAX_CLIENTS = 200
/** Never returned, even if someone adds them to an agent's section list. */
const NEVER_RETURN = new Set(['credentials', 'legacy'])

type ParsedBrain = z.infer<typeof clientBrainSchema>

function parseBrain(raw: unknown): ParsedBrain | null {
  const parsed = clientBrainSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/** Allow-list: only keys this agent reads, never the whole object. */
function pickBrain(brain: ParsedBrain | null, agentKey: RunContext['token']['agentKey']) {
  const out: Record<string, string | unknown[]> = {}
  if (!brain) return out
  for (const key of AGENT_BRAIN_SECTIONS[agentKey]) {
    if (NEVER_RETURN.has(key)) continue
    const section = BRAIN_SECTIONS.find((s) => s.key === key)
    if (section) {
      const bucket = brain[section.group] as Record<string, string | undefined> | undefined
      const v = bucket?.[key]
      if (v && v.trim()) out[key] = v
      continue
    }
    if (BRAIN_LISTS.some((l) => l.key === key)) {
      const arr = (brain as unknown as Record<string, unknown[] | undefined>)[key]
      if (arr && arr.length > 0) out[key] = arr
    }
  }
  return out
}

export function registerAgentClientTools(server: AgentToolServer, ctx: RunContext): void {
  const { token } = ctx

  server.tool(
    'list_clients',
    "Lists this agency's active clients (id, business name, website, service area, services). Call this first, then ask the user to confirm which client they mean before calling get_client.",
    {},
    async () => {
      const rows = await tenantDb(token.agencyId).clientAccount.findMany({
        where: { status: 'ACTIVE', ...(token.clientAccountId ? { id: token.clientAccountId } : {}) },
        select: { id: true, businessName: true, website: true, serviceArea: true, brain: true },
        orderBy: { businessName: 'asc' },
        take: MAX_CLIENTS,
      })
      return ok({
        clients: rows.map((c) => ({
          id: c.id,
          businessName: c.businessName,
          website: c.website,
          serviceArea: c.serviceArea,
          services: parseBrain(c.brain)?.serviceList ?? [],
        })),
      })
    },
  )

  server.tool(
    'get_client',
    "Returns one client's facts, the Brain sections this agent uses, the agency playbook, a ready-to-read context text, and what is missing. Call list_clients first and ask the user to confirm the client before calling this.",
    { clientAccountId: z.string().min(1).max(64) },
    async ({ clientAccountId }) => {
      const scope = await assertClientInScope(ctx, clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      const client = await tenantDb(token.agencyId).clientAccount.findFirst({
        where: { id: scope.id },
        select: { businessName: true, website: true, phone: true, address: true, serviceArea: true, brain: true },
      })
      if (!client) return err(CLIENT_SCOPE_REFUSAL)
      const facts: ClientFacts = {
        businessName: client.businessName,
        website: client.website,
        phone: client.phone,
        address: client.address,
        serviceArea: client.serviceArea,
      }
      const playbook = await readAgencyPlaybook(token.agencyId)
      const parsed = parseBrain(client.brain)
      // Second guard: the context renderer would print `credentials` if an agent's list named it.
      const safeBrain = parsed ? { ...parsed, credentials: undefined, legacy: undefined } : null
      return ok({
        facts,
        brain: pickBrain(parsed, token.agentKey),
        playbook,
        context: buildAgentContext({ agentKey: token.agentKey, facts, brain: safeBrain, playbook }),
        missing: missingForAgent(safeBrain, token.agentKey),
      })
    },
  )
}
