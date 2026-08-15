export function slugifyClientName(name: string): string {
  const s = (name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return s.length ? s : 'client'
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()

export interface BridgeAccount {
  id: string
  businessName: string
  contactEmail: string | null
  ghlLocationId: string | null
  projectClientIds: string[]
}
export interface BridgeCandidate {
  id: string
  name: string
  contactEmail: string | null
  ghlLocationId: string | null
  clientAccountId: string | null
}
export type MatchDecision =
  | { action: 'link'; clientId: string }
  | { action: 'create' }
  | { action: 'ambiguous'; note: string }
  | { action: 'conflict'; clientId: string; note: string }

/**
 * Decide how a ClientAccount should map to an AI-Agents Client, given the full
 * candidate list. Pure — no I/O. Match order (first rule that yields exactly one
 * candidate wins): shared project client id, then equal ghlLocationId, then equal
 * normalized contactEmail, then equal normalized name vs businessName.
 */
export function chooseAgentClientMatch(
  account: BridgeAccount,
  candidates: BridgeCandidate[],
): MatchDecision {
  // Idempotent short-circuit: a candidate already bound to this account.
  const mine = candidates.find((c) => c.clientAccountId === account.id)
  if (mine) return { action: 'link', clientId: mine.id }

  const rules: ((c: BridgeCandidate) => boolean)[] = [
    (c) => account.projectClientIds.includes(c.id),
    (c) => !!account.ghlLocationId && account.ghlLocationId === c.ghlLocationId,
    (c) => !!norm(account.contactEmail) && norm(account.contactEmail) === norm(c.contactEmail),
    (c) => norm(account.businessName) === norm(c.name),
  ]

  for (const rule of rules) {
    const hits = candidates.filter(rule)
    if (hits.length === 0) continue
    if (hits.length > 1) {
      return {
        action: 'ambiguous',
        note: `${hits.length} candidate clients match (${hits.map((h) => h.id).join(', ')})`,
      }
    }
    const only = hits[0]
    if (only.clientAccountId && only.clientAccountId !== account.id) {
      return {
        action: 'conflict',
        clientId: only.id,
        note: `client ${only.id} already linked to account ${only.clientAccountId}`,
      }
    }
    return { action: 'link', clientId: only.id }
  }
  return { action: 'create' }
}
