import prisma from '@/lib/prisma'
import { tenantDb } from '@/lib/tenant/db'
import { agentAccessBlock } from '@/lib/agency-agents/features'
import type { AgentRunToken } from '@/lib/agency-agents/run-token'

/** One message for a foreign client and a missing one, so ids can't be probed. */
export const CLIENT_SCOPE_REFUSAL = "That client isn't available to this chat."

export type RunContext = { token: AgentRunToken; agency: { id: string; kind: string; name: string } }

/**
 * Reads the run's agency fresh on every request, so switching AI agents off stops an
 * agency's running chat at its next call (our team's keep going). A client-level token must still name a client of
 * this agency.
 */
export async function loadRunContext(token: AgentRunToken): Promise<RunContext | { error: string; status: 403 }> {
  const agency = await prisma.agency.findUnique({
    where: { id: token.agencyId },
    select: { id: true, kind: true, name: true, features: true },
  })
  if (!agency) return { error: 'Agency not found.', status: 403 }
  const blocked = agentAccessBlock(agency, token.access)
  if (blocked) return { error: blocked, status: 403 }
  if (token.clientAccountId) {
    const client = await tenantDb(token.agencyId).clientAccount.findFirst({
      where: { id: token.clientAccountId },
      select: { id: true },
    })
    if (!client) return { error: CLIENT_SCOPE_REFUSAL, status: 403 }
  }
  return { token, agency: { id: agency.id, kind: agency.kind, name: agency.name } }
}

/** Confirms a client id is one this chat may touch. */
export async function assertClientInScope(
  ctx: RunContext,
  clientAccountId: string,
): Promise<{ id: string } | { error: string }> {
  const { token } = ctx
  if (token.clientAccountId) {
    // loadRunContext already checked this client belongs to the agency.
    return clientAccountId === token.clientAccountId ? { id: clientAccountId } : { error: CLIENT_SCOPE_REFUSAL }
  }
  const client = await tenantDb(token.agencyId).clientAccount.findFirst({
    where: { id: clientAccountId },
    select: { id: true },
  })
  return client ? { id: client.id } : { error: CLIENT_SCOPE_REFUSAL }
}
