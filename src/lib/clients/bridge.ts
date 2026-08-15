import prisma from '@/lib/prisma'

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

export interface BridgeReport {
  dryRun: boolean
  accountsTotal: number
  alreadyLinked: number
  linked: string[]
  created: string[]
  ambiguous: { accountId: string; note: string }[]
  conflicts: { accountId: string; note: string }[]
  errors: { ref: string; message: string }[]
}

async function uniqueSlug(base: string): Promise<string> {
  let slug = base
  let n = 1
  // eslint-disable-next-line no-await-in-loop
  while (await prisma.client.findUnique({ where: { slug }, select: { id: true } })) {
    n += 1
    slug = `${base}-${n}`
  }
  return slug
}

/**
 * One-time backfill: link every ClientAccount to a 1:1 agent Client, creating a
 * minimal Client where none matches. Idempotent — accounts with an existing
 * agentClient are skipped. Run with `{ dryRun: true }` first and inspect.
 */
export async function reconcileClientBridges(
  { dryRun = true }: { dryRun?: boolean } = {},
): Promise<BridgeReport> {
  const report: BridgeReport = {
    dryRun,
    accountsTotal: 0,
    alreadyLinked: 0,
    linked: [],
    created: [],
    ambiguous: [],
    conflicts: [],
    errors: [],
  }

  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })
  if (!admin) {
    report.errors.push({ ref: 'user', message: 'no ADMIN user to own created clients' })
    return report
  }

  const accounts = await prisma.clientAccount.findMany({
    select: {
      id: true,
      businessName: true,
      contactEmail: true,
      ghlLocationId: true,
      agentClient: { select: { id: true } },
      project: { select: { clientLinks: { select: { clientId: true } } } },
    },
  })
  report.accountsTotal = accounts.length

  const candidates = (await prisma.client.findMany({
    select: { id: true, name: true, contactEmail: true, ghlLocationId: true, clientAccountId: true },
  })) as BridgeCandidate[]

  for (const a of accounts) {
    try {
      if (a.agentClient) {
        report.alreadyLinked++
        continue
      }
      const account: BridgeAccount = {
        id: a.id,
        businessName: a.businessName,
        contactEmail: a.contactEmail,
        ghlLocationId: a.ghlLocationId,
        projectClientIds: a.project?.clientLinks.map((l) => l.clientId) ?? [],
      }
      const decision = chooseAgentClientMatch(account, candidates)
      if (decision.action === 'ambiguous') {
        report.ambiguous.push({ accountId: a.id, note: decision.note })
        continue
      }
      if (decision.action === 'conflict') {
        report.conflicts.push({ accountId: a.id, note: decision.note })
        continue
      }
      if (decision.action === 'link') {
        if (!dryRun) {
          await prisma.client.update({
            where: { id: decision.clientId },
            data: { clientAccountId: a.id },
          })
        }
        // Reflect locally so a later account can't re-match the same client.
        const c = candidates.find((x) => x.id === decision.clientId)
        if (c) c.clientAccountId = a.id
        report.linked.push(a.id)
        continue
      }
      // create
      if (!dryRun) {
        const slug = await uniqueSlug(slugifyClientName(a.businessName))
        const created = await prisma.client.create({
          data: { name: a.businessName, slug, clientAccountId: a.id, createdById: admin.id },
        })
        candidates.push({
          id: created.id,
          name: a.businessName,
          contactEmail: a.contactEmail,
          ghlLocationId: a.ghlLocationId,
          clientAccountId: a.id,
        })
      }
      report.created.push(a.id)
    } catch (e) {
      report.errors.push({
        ref: `account:${a.id}`,
        message: e instanceof Error ? e.message : String(e),
      })
    }
  }
  return report
}

/**
 * Forward hook: ensure a single ClientAccount is bridged to an agent Client.
 * Links an existing match or creates a minimal Client. Returns null on
 * ambiguous/conflict or when prerequisites (account, admin) are missing —
 * callers treat this best-effort and never block on it.
 */
export async function linkOrCreateAgentClientForAccount(
  clientAccountId: string,
): Promise<{ clientId: string; created: boolean } | null> {
  const a = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      id: true,
      businessName: true,
      contactEmail: true,
      ghlLocationId: true,
      agentClient: { select: { id: true } },
      project: { select: { clientLinks: { select: { clientId: true } } } },
    },
  })
  if (!a) return null
  if (a.agentClient) return { clientId: a.agentClient.id, created: false }

  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })
  if (!admin) return null

  const candidates = (await prisma.client.findMany({
    select: { id: true, name: true, contactEmail: true, ghlLocationId: true, clientAccountId: true },
  })) as BridgeCandidate[]

  const decision = chooseAgentClientMatch(
    {
      id: a.id,
      businessName: a.businessName,
      contactEmail: a.contactEmail,
      ghlLocationId: a.ghlLocationId,
      projectClientIds: a.project?.clientLinks.map((l) => l.clientId) ?? [],
    },
    candidates,
  )
  if (decision.action === 'link') {
    await prisma.client.update({
      where: { id: decision.clientId },
      data: { clientAccountId: a.id },
    })
    return { clientId: decision.clientId, created: false }
  }
  if (decision.action === 'ambiguous' || decision.action === 'conflict') return null
  const slug = await uniqueSlug(slugifyClientName(a.businessName))
  const created = await prisma.client.create({
    data: { name: a.businessName, slug, clientAccountId: a.id, createdById: admin.id },
  })
  return { clientId: created.id, created: true }
}

/** Compact console summary of a bridge report. */
export function formatBridgeReport(r: BridgeReport): string {
  return [
    `=== Client<->ClientAccount bridge (${r.dryRun ? 'DRY RUN' : 'APPLIED'}) ===`,
    `accounts total:   ${r.accountsTotal}`,
    `already linked:   ${r.alreadyLinked}`,
    `linked existing:  ${r.linked.length}`,
    `created new:      ${r.created.length}`,
    `ambiguous:        ${r.ambiguous.length}`,
    `conflicts:        ${r.conflicts.length}`,
    `errors:           ${r.errors.length}`,
    ...(r.ambiguous.length
      ? ['\n-- Ambiguous --', ...r.ambiguous.map((x) => `  • ${x.accountId}: ${x.note}`)]
      : []),
    ...(r.conflicts.length
      ? ['\n-- Conflicts --', ...r.conflicts.map((x) => `  • ${x.accountId}: ${x.note}`)]
      : []),
    ...(r.errors.length
      ? ['\n-- Errors --', ...r.errors.map((x) => `  • ${x.ref}: ${x.message}`)]
      : []),
  ].join('\n')
}
