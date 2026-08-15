# Client Brain — Phase 0.0 (Bridge & Backfill) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every `ClientAccount` a 1:1 link to an AI-Agents `Client` (creating one when missing) so the Client Brain becomes a single source of truth — with zero user-facing UI in this phase.

**Architecture:** Add a nullable, unique `Client.clientAccountId` FK (+ inverse). A pure matcher (`chooseAgentClientMatch`) decides link/create/ambiguous/conflict per account from candidate clients; `reconcileClientBridges({dryRun})` orchestrates it over all accounts (dry-run first, idempotent), mirroring the existing `reconcileClientAccounts` in `src/lib/clients/reconcile.ts`. A forward hook `linkOrCreateAgentClientForAccount` keeps new accounts linked. A `tsx` runner script drives the one-time backfill.

**Tech Stack:** Next.js 16 / TypeScript, Prisma 7 + PostgreSQL, Jest (jest.mock of `@/lib/prisma`), `tsx` for scripts, `dotenv`.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-15-client-brain-design.md` (§4.2 bridge, §5 backfill).
- Migrations run against the separate shadow DB: `prisma migrate dev` uses `SHADOW_DATABASE_URL` (`mm_shadow` on the VPS). All schema changes here are **additive + nullable** → safe on the shared prod DB.
- Prisma client is generated to `src/generated/prisma/` and imported as `@prisma/client`; the singleton is `@/lib/prisma` (default export).
- Path alias `@/*` → `src/*`. Filenames: kebab-case for libs; camelCase functions.
- Commit prefixes: `feat:` / `feat(scope):` / `chore:` / `test:`. Include the trailer exactly:
  `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`.
- Never modify the AI-Agents → Client module UI (spec §2 #5). This phase touches schema, `src/lib/clients/*`, and `scripts/` only.
- `Client.create` requires `name`, a **unique** `slug`, and `createdById`. The built-in Client Assistant is lazy-created elsewhere — do **not** create it here.

---

### Task 1: Schema — the 1:1 bridge FK + migration

**Files:**
- Modify: `prisma/schema.prisma` (model `Client` ~line 1244; model `ClientAccount` ~line 163)
- Migration: `prisma/migrations/<timestamp>_client_agent_bridge/migration.sql` (generated)

**Interfaces:**
- Produces: `Client.clientAccountId: string | null` (`@unique`), relation `Client.clientAccount`; inverse `ClientAccount.agentClient: Client | null`. Relation name `"ClientAccountBridge"`.

- [ ] **Step 1: Add the FK + relation to `Client`**

In `model Client { ... }`, after `ghlLocationId String?`, add:

```prisma
  // 1:1 bridge to the canonical hub record. Nullable — backfilled by
  // reconcileClientBridges; kept in sync forward by linkOrCreateAgentClientForAccount.
  clientAccountId String?        @unique
  clientAccount   ClientAccount? @relation("ClientAccountBridge", fields: [clientAccountId], references: [id], onDelete: SetNull)
```

- [ ] **Step 2: Add the inverse relation to `ClientAccount`**

In `model ClientAccount { ... }`, near the other relations, add:

```prisma
  // Bridged AI-Agents workspace (1:1). See Client.clientAccountId.
  agentClient Client? @relation("ClientAccountBridge")
```

- [ ] **Step 3: Generate the migration**

Run: `npx prisma migrate dev --name client_agent_bridge`
Expected: a new migration folder is created; `ALTER TABLE "Client" ADD COLUMN "clientAccountId" TEXT;` + a unique index; Prisma client regenerates with no errors.

- [ ] **Step 4: Verify types compile**

Run: `npx tsc --noEmit`
Expected: PASS (no errors introduced).

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(clients): add 1:1 Client<->ClientAccount bridge FK

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Pure helpers — slug + match decision

**Files:**
- Create: `src/lib/clients/bridge.ts`
- Test: `src/lib/clients/__tests__/bridge-match.test.ts`

**Interfaces:**
- Produces:
  - `slugifyClientName(name: string): string` — lowercase, non-alnum → `-`, collapse/trim dashes, fallback `"client"`.
  - `type BridgeAccount = { id: string; businessName: string; contactEmail: string | null; ghlLocationId: string | null; projectClientIds: string[] }`
  - `type BridgeCandidate = { id: string; name: string; contactEmail: string | null; ghlLocationId: string | null; clientAccountId: string | null }`
  - `type MatchDecision = { action: 'link'; clientId: string } | { action: 'create' } | { action: 'ambiguous'; note: string } | { action: 'conflict'; clientId: string; note: string }`
  - `chooseAgentClientMatch(account: BridgeAccount, candidates: BridgeCandidate[]): MatchDecision`
- Consumes: nothing (pure).

**Match order** (first ordered rule producing exactly one candidate wins): (1) a candidate whose `id` is in `account.projectClientIds`; (2) equal non-null `ghlLocationId`; (3) equal normalized `contactEmail`; (4) equal normalized `name` vs `businessName`. A single match that is already linked to a *different* account → `conflict`. Multiple distinct matches at the winning rule → `ambiguous`. No match at any rule → `create`. A candidate already linked to *this* account short-circuits to `link` (idempotent).

- [ ] **Step 1: Write the failing tests**

```ts
import { slugifyClientName, chooseAgentClientMatch, type BridgeAccount, type BridgeCandidate } from '../bridge'

const acct = (o: Partial<BridgeAccount> = {}): BridgeAccount => ({
  id: 'acc1', businessName: 'Acme Plumbing', contactEmail: 'joe@acme.com',
  ghlLocationId: 'loc1', projectClientIds: [], ...o,
})
const cand = (o: Partial<BridgeCandidate> = {}): BridgeCandidate => ({
  id: 'cl1', name: 'Acme Plumbing', contactEmail: 'joe@acme.com',
  ghlLocationId: 'loc1', clientAccountId: null, ...o,
})

describe('slugifyClientName', () => {
  it('slugifies', () => expect(slugifyClientName('Acme Plumbing!')).toBe('acme-plumbing'))
  it('falls back on empty', () => expect(slugifyClientName('   ')).toBe('client'))
})

describe('chooseAgentClientMatch', () => {
  it('links via shared project client id first', () => {
    const d = chooseAgentClientMatch(acct({ projectClientIds: ['cl9'], ghlLocationId: null, contactEmail: null }),
      [cand({ id: 'cl9', ghlLocationId: null, contactEmail: null, name: 'Different' })])
    expect(d).toEqual({ action: 'link', clientId: 'cl9' })
  })
  it('links via ghlLocationId', () => {
    expect(chooseAgentClientMatch(acct({ contactEmail: null }), [cand({ id: 'cl2', name: 'x', contactEmail: null })]))
      .toEqual({ action: 'link', clientId: 'cl2' })
  })
  it('links via email when no ghl match', () => {
    expect(chooseAgentClientMatch(acct({ ghlLocationId: null }), [cand({ id: 'cl3', ghlLocationId: null, name: 'x' })]))
      .toEqual({ action: 'link', clientId: 'cl3' })
  })
  it('links via normalized name last', () => {
    expect(chooseAgentClientMatch(acct({ ghlLocationId: null, contactEmail: null }),
      [cand({ id: 'cl4', ghlLocationId: null, contactEmail: null, name: 'acme plumbing' })]))
      .toEqual({ action: 'link', clientId: 'cl4' })
  })
  it('creates when nothing matches', () => {
    expect(chooseAgentClientMatch(acct({ ghlLocationId: null, contactEmail: null, businessName: 'Nomatch' }),
      [cand()])).toEqual({ action: 'create' })
  })
  it('flags conflict when the only match is linked to another account', () => {
    const d = chooseAgentClientMatch(acct(), [cand({ clientAccountId: 'other' })])
    expect(d.action).toBe('conflict')
  })
  it('is idempotent: already linked to this account -> link', () => {
    expect(chooseAgentClientMatch(acct(), [cand({ clientAccountId: 'acc1' })]))
      .toEqual({ action: 'link', clientId: 'cl1' })
  })
  it('flags ambiguous when two distinct candidates match the winning rule', () => {
    const d = chooseAgentClientMatch(acct(), [cand({ id: 'a' }), cand({ id: 'b' })])
    expect(d.action).toBe('ambiguous')
  })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx jest src/lib/clients/__tests__/bridge-match.test.ts`
Expected: FAIL — `bridge` module / exports not found.

- [ ] **Step 3: Implement the helpers**

Create `src/lib/clients/bridge.ts`:

```ts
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
      return { action: 'ambiguous', note: `${hits.length} candidate clients match (${hits.map((h) => h.id).join(', ')})` }
    }
    const only = hits[0]
    if (only.clientAccountId && only.clientAccountId !== account.id) {
      return { action: 'conflict', clientId: only.id, note: `client ${only.id} already linked to account ${only.clientAccountId}` }
    }
    return { action: 'link', clientId: only.id }
  }
  return { action: 'create' }
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx jest src/lib/clients/__tests__/bridge-match.test.ts`
Expected: PASS (all cases).

- [ ] **Step 5: Commit**

```bash
git add src/lib/clients/bridge.ts src/lib/clients/__tests__/bridge-match.test.ts
git commit -m "feat(clients): pure agent-client match decision + slug helper

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: `reconcileClientBridges` + report formatter

**Files:**
- Modify: `src/lib/clients/bridge.ts`
- Test: `src/lib/clients/__tests__/bridge-reconcile.test.ts`

**Interfaces:**
- Consumes: `chooseAgentClientMatch`, `slugifyClientName` (Task 2); `prisma` (`@/lib/prisma`).
- Produces:
  - `type BridgeReport = { dryRun: boolean; accountsTotal: number; alreadyLinked: number; linked: string[]; created: string[]; ambiguous: {accountId:string;note:string}[]; conflicts: {accountId:string;note:string}[]; errors: {ref:string;message:string}[] }`
  - `reconcileClientBridges(opts?: { dryRun?: boolean }): Promise<BridgeReport>`
  - `formatBridgeReport(r: BridgeReport): string`
  - `linkOrCreateAgentClientForAccount(clientAccountId: string): Promise<{ clientId: string; created: boolean } | null>` (used here + Task 4)

**Data loading:** `prisma.clientAccount.findMany` selecting `id, businessName, contactEmail, ghlLocationId, agentClient: { select: { id } }, project: { select: { clientLinks: { select: { clientId: true } } } }`. Candidates: `prisma.client.findMany` selecting `id, name, contactEmail, ghlLocationId, clientAccountId`. Skip accounts whose `agentClient` already exists (count as `alreadyLinked`). For `create`, generate a unique slug (query `prisma.client.findUnique({where:{slug}})`, append `-2`, `-3`, … on collision) and use the first ADMIN user's id as `createdById` (`prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id } }`); error the whole run early if none).

- [ ] **Step 1: Write the failing tests**

```ts
const accountFindMany = jest.fn()
const clientFindMany = jest.fn()
const clientFindUnique = jest.fn()
const clientCreate = jest.fn()
const clientUpdate = jest.fn()
const userFindFirst = jest.fn()

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    clientAccount: { findMany: (...a: unknown[]) => accountFindMany(...a) },
    client: {
      findMany: (...a: unknown[]) => clientFindMany(...a),
      findUnique: (...a: unknown[]) => clientFindUnique(...a),
      create: (...a: unknown[]) => clientCreate(...a),
      update: (...a: unknown[]) => clientUpdate(...a),
    },
    user: { findFirst: (...a: unknown[]) => userFindFirst(...a) },
  },
}))

import { reconcileClientBridges } from '../bridge'

beforeEach(() => {
  jest.clearAllMocks()
  userFindFirst.mockResolvedValue({ id: 'admin1' })
  clientFindUnique.mockResolvedValue(null) // slug never collides by default
})

const account = (o = {}) => ({
  id: 'acc1', businessName: 'Acme', contactEmail: 'j@acme.com', ghlLocationId: 'loc1',
  agentClient: null, project: { clientLinks: [] }, ...o,
})

it('links an existing candidate by ghlLocationId (no create)', async () => {
  accountFindMany.mockResolvedValue([account()])
  clientFindMany.mockResolvedValue([{ id: 'cl1', name: 'x', contactEmail: null, ghlLocationId: 'loc1', clientAccountId: null }])
  const r = await reconcileClientBridges({ dryRun: false })
  expect(clientUpdate).toHaveBeenCalledWith({ where: { id: 'cl1' }, data: { clientAccountId: 'acc1' } })
  expect(clientCreate).not.toHaveBeenCalled()
  expect(r.linked).toEqual(['acc1'])
})

it('creates a client with a slug + admin creator when nothing matches', async () => {
  accountFindMany.mockResolvedValue([account({ businessName: 'Nomatch Co' })])
  clientFindMany.mockResolvedValue([])
  clientCreate.mockResolvedValue({ id: 'newcl' })
  const r = await reconcileClientBridges({ dryRun: false })
  const arg = clientCreate.mock.calls[0][0].data
  expect(arg).toMatchObject({ name: 'Nomatch Co', slug: 'nomatch-co', clientAccountId: 'acc1', createdById: 'admin1' })
  expect(r.created).toEqual(['acc1'])
})

it('skips accounts that already have an agentClient (idempotent)', async () => {
  accountFindMany.mockResolvedValue([account({ agentClient: { id: 'clX' } })])
  clientFindMany.mockResolvedValue([])
  const r = await reconcileClientBridges({ dryRun: false })
  expect(r.alreadyLinked).toBe(1)
  expect(clientCreate).not.toHaveBeenCalled()
  expect(clientUpdate).not.toHaveBeenCalled()
})

it('dry-run performs no writes', async () => {
  accountFindMany.mockResolvedValue([account()])
  clientFindMany.mockResolvedValue([{ id: 'cl1', name: 'x', contactEmail: null, ghlLocationId: 'loc1', clientAccountId: null }])
  await reconcileClientBridges({ dryRun: true })
  expect(clientUpdate).not.toHaveBeenCalled()
  expect(clientCreate).not.toHaveBeenCalled()
})

it('de-collides slug on clash', async () => {
  accountFindMany.mockResolvedValue([account({ businessName: 'Acme' })])
  clientFindMany.mockResolvedValue([])
  clientFindUnique.mockResolvedValueOnce({ id: 'dup' }).mockResolvedValue(null) // 'acme' taken, 'acme-2' free
  clientCreate.mockResolvedValue({ id: 'newcl' })
  await reconcileClientBridges({ dryRun: false })
  expect(clientCreate.mock.calls[0][0].data.slug).toBe('acme-2')
})

it('records conflicts without writing', async () => {
  accountFindMany.mockResolvedValue([account()])
  clientFindMany.mockResolvedValue([{ id: 'cl1', name: 'x', contactEmail: null, ghlLocationId: 'loc1', clientAccountId: 'otherAcc' }])
  const r = await reconcileClientBridges({ dryRun: false })
  expect(r.conflicts).toHaveLength(1)
  expect(clientUpdate).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx jest src/lib/clients/__tests__/bridge-reconcile.test.ts`
Expected: FAIL — `reconcileClientBridges` not exported.

- [ ] **Step 3: Implement `reconcileClientBridges` + `linkOrCreateAgentClientForAccount` + `formatBridgeReport`**

Append to `src/lib/clients/bridge.ts`:

```ts
import prisma from '@/lib/prisma'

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

export async function reconcileClientBridges(
  { dryRun = true }: { dryRun?: boolean } = {},
): Promise<BridgeReport> {
  const report: BridgeReport = {
    dryRun, accountsTotal: 0, alreadyLinked: 0,
    linked: [], created: [], ambiguous: [], conflicts: [], errors: [],
  }

  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })
  if (!admin) {
    report.errors.push({ ref: 'user', message: 'no ADMIN user to own created clients' })
    return report
  }

  const accounts = await prisma.clientAccount.findMany({
    select: {
      id: true, businessName: true, contactEmail: true, ghlLocationId: true,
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
      if (a.agentClient) { report.alreadyLinked++; continue }
      const account: BridgeAccount = {
        id: a.id, businessName: a.businessName, contactEmail: a.contactEmail,
        ghlLocationId: a.ghlLocationId,
        projectClientIds: a.project?.clientLinks.map((l) => l.clientId) ?? [],
      }
      const decision = chooseAgentClientMatch(account, candidates)
      if (decision.action === 'ambiguous') { report.ambiguous.push({ accountId: a.id, note: decision.note }); continue }
      if (decision.action === 'conflict') { report.conflicts.push({ accountId: a.id, note: decision.note }); continue }
      if (decision.action === 'link') {
        if (!dryRun) await prisma.client.update({ where: { id: decision.clientId }, data: { clientAccountId: a.id } })
        // reflect locally so a later account can't re-match the same client
        const c = candidates.find((x) => x.id === decision.clientId); if (c) c.clientAccountId = a.id
        report.linked.push(a.id); continue
      }
      // create
      if (!dryRun) {
        const slug = await uniqueSlug(slugifyClientName(a.businessName))
        const created = await prisma.client.create({
          data: { name: a.businessName, slug, clientAccountId: a.id, createdById: admin.id },
        })
        candidates.push({ id: created.id, name: a.businessName, contactEmail: a.contactEmail, ghlLocationId: a.ghlLocationId, clientAccountId: a.id })
      }
      report.created.push(a.id)
    } catch (e) {
      report.errors.push({ ref: `account:${a.id}`, message: e instanceof Error ? e.message : String(e) })
    }
  }
  return report
}

export async function linkOrCreateAgentClientForAccount(
  clientAccountId: string,
): Promise<{ clientId: string; created: boolean } | null> {
  const a = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      id: true, businessName: true, contactEmail: true, ghlLocationId: true,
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
    { id: a.id, businessName: a.businessName, contactEmail: a.contactEmail, ghlLocationId: a.ghlLocationId,
      projectClientIds: a.project?.clientLinks.map((l) => l.clientId) ?? [] },
    candidates,
  )
  if (decision.action === 'link') {
    await prisma.client.update({ where: { id: decision.clientId }, data: { clientAccountId: a.id } })
    return { clientId: decision.clientId, created: false }
  }
  if (decision.action === 'ambiguous' || decision.action === 'conflict') return null
  const slug = await uniqueSlug(slugifyClientName(a.businessName))
  const created = await prisma.client.create({
    data: { name: a.businessName, slug, clientAccountId: a.id, createdById: admin.id },
  })
  return { clientId: created.id, created: true }
}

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
    ...(r.ambiguous.length ? ['\n-- Ambiguous --', ...r.ambiguous.map((x) => `  • ${x.accountId}: ${x.note}`)] : []),
    ...(r.conflicts.length ? ['\n-- Conflicts --', ...r.conflicts.map((x) => `  • ${x.accountId}: ${x.note}`)] : []),
    ...(r.errors.length ? ['\n-- Errors --', ...r.errors.map((x) => `  • ${x.ref}: ${x.message}`)] : []),
  ].join('\n')
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx jest src/lib/clients/__tests__/bridge-reconcile.test.ts`
Expected: PASS (all cases).

- [ ] **Step 5: Commit**

```bash
git add src/lib/clients/bridge.ts src/lib/clients/__tests__/bridge-reconcile.test.ts
git commit -m "feat(clients): reconcileClientBridges backfill + forward hook helper

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Wire the forward hook into the account-create path

**Files:**
- Modify: `src/lib/clients/upsert.ts` (`upsertClientAccountForProject`, the `created` branch ~line 162-182)
- Test: `src/lib/clients/__tests__/bridge-hook.test.ts`

**Interfaces:**
- Consumes: `linkOrCreateAgentClientForAccount` (Task 3).
- Behavior: after a **new** ClientAccount is created + linked to its project, call `linkOrCreateAgentClientForAccount(clientAccountId)` best-effort (wrapped in try/catch — never fail account creation). Not called on the update branch.

- [ ] **Step 1: Write the failing test**

```ts
const linkOrCreate = jest.fn()
jest.mock('../bridge', () => ({ linkOrCreateAgentClientForAccount: (...a: unknown[]) => linkOrCreate(...a) }))

const accountCreate = jest.fn()
const projectUpdate = jest.fn()
const accountUpdate = jest.fn()
const projectFindUnique = jest.fn()
const accountFindUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    project: { findUnique: (...a: unknown[]) => projectFindUnique(...a), update: (...a: unknown[]) => projectUpdate(...a) },
    clientAccount: { create: (...a: unknown[]) => accountCreate(...a), update: (...a: unknown[]) => accountUpdate(...a), findUnique: (...a: unknown[]) => accountFindUnique(...a) },
  },
}))
jest.mock('../sync-magnet', () => ({ syncClientAccountToMagnet: jest.fn() }))
jest.mock('@/lib/magnet/db', () => ({ isMagnetConfigured: () => false }))

import { upsertClientAccountForProject } from '../upsert'

beforeEach(() => jest.clearAllMocks())

it('calls the bridge hook after creating a new account', async () => {
  projectFindUnique.mockResolvedValue({ id: 'p1', name: 'Acme', kind: 'CLIENT', clientEmail: 'j@acme.com', magnetClientId: null, clientAccountId: null, overview: null })
  accountCreate.mockResolvedValue({ id: 'accNew', magnetClientId: null })
  accountFindUnique.mockResolvedValue({ id: 'accNew' })
  await upsertClientAccountForProject('p1', { writeThrough: false })
  expect(linkOrCreate).toHaveBeenCalledWith('accNew')
})

it('does not throw if the bridge hook fails', async () => {
  projectFindUnique.mockResolvedValue({ id: 'p1', name: 'Acme', kind: 'CLIENT', clientEmail: null, magnetClientId: null, clientAccountId: null, overview: null })
  accountCreate.mockResolvedValue({ id: 'accNew', magnetClientId: null })
  accountFindUnique.mockResolvedValue({ id: 'accNew' })
  linkOrCreate.mockRejectedValue(new Error('boom'))
  await expect(upsertClientAccountForProject('p1', { writeThrough: false })).resolves.toMatchObject({ created: true })
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/clients/__tests__/bridge-hook.test.ts`
Expected: FAIL — hook not called (`linkOrCreate` receives 0 calls).

- [ ] **Step 3: Add the hook call**

In `src/lib/clients/upsert.ts`, import at top:

```ts
import { linkOrCreateAgentClientForAccount } from "./bridge";
```

In `upsertClientAccountForProject`, inside the `else` (create) branch, immediately after the `prisma.project.update({...})` that sets `clientAccountId` and before the `if (writeThrough)` block, add:

```ts
    // Forward bridge: keep the new hub record 1:1 with an agent Client.
    // Best-effort — never block account creation on this.
    try {
      await linkOrCreateAgentClientForAccount(clientAccountId);
    } catch (e) {
      console.error("[bridge] linkOrCreateAgentClientForAccount failed", e);
    }
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest src/lib/clients/__tests__/bridge-hook.test.ts`
Expected: PASS (both cases).

- [ ] **Step 5: Full test + typecheck**

Run: `npx jest src/lib/clients && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/clients/upsert.ts src/lib/clients/__tests__/bridge-hook.test.ts
git commit -m "feat(clients): auto-bridge agent Client on new account creation

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Backfill runner script + dry-run verification

**Files:**
- Create: `scripts/reconcile-client-bridges.ts`

**Interfaces:**
- Consumes: `reconcileClientBridges`, `formatBridgeReport` (Task 3).

- [ ] **Step 1: Write the runner (mirror `scripts/reconcile-client-accounts.ts`)**

```ts
/**
 * One-time backfill: link every ClientAccount to a 1:1 AI-Agents Client,
 * creating a minimal Client where none matches. See src/lib/clients/bridge.ts.
 * Idempotent — accounts already bridged are skipped.
 *
 *   npx tsx scripts/reconcile-client-bridges.ts            # dry-run (default)
 *   npx tsx scripts/reconcile-client-bridges.ts --apply    # commit writes
 */
import "dotenv/config";
import prisma from "@/lib/prisma";
import { reconcileClientBridges, formatBridgeReport } from "@/lib/clients/bridge";

const APPLY = process.argv.includes("--apply");

async function main() {
  const report = await reconcileClientBridges({ dryRun: !APPLY });
  console.log("\n" + formatBridgeReport(report) + "\n");
  console.log(APPLY ? "Bridge reconciliation complete.\n" : "Re-run with --apply to commit these changes.\n");
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
```

- [ ] **Step 2: Run the dry-run against the real DB**

Run: `npx tsx scripts/reconcile-client-bridges.ts`
Expected: prints the report with `DRY RUN`; `accounts total` ≈ 97; **no** ambiguous/conflict surprises. Inspect the counts. Do **not** pass `--apply` yet — applying is a human decision after review (out of this plan's automated scope).

- [ ] **Step 3: Commit the script**

```bash
git add scripts/reconcile-client-bridges.ts
git commit -m "chore(clients): backfill runner for the agent-client bridge

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage (spec §4.2 + §5):**
- 1:1 FK + inverse relation → Task 1. ✔
- Ordered match-or-create matcher → Task 2 (`chooseAgentClientMatch`). ✔
- Idempotent reconcile, dry-run first, per-error isolation, report → Task 3. ✔
- Slug uniqueness risk (spec §5) → Task 3 `uniqueSlug` + Task 2 test. ✔
- No 97-agent blow-up (lazy built-in) → guaranteed by creating only `Client` rows (Task 3); documented. ✔
- Forward hook on account creation → Task 4. ✔
- Backfill run vehicle → Task 5. ✔
- No user-facing UI this phase → confirmed (schema + lib + script only). ✔

**Placeholder scan:** none — every step has real code or a concrete command + expected output.

**Type consistency:** `BridgeAccount` / `BridgeCandidate` / `MatchDecision` / `BridgeReport` defined in Task 2–3 and consumed consistently in Tasks 3–4; `reconcileClientBridges({dryRun})` / `linkOrCreateAgentClientForAccount(id)` / `formatBridgeReport(r)` signatures identical across definition, tests, and script.

**Note for executor:** `--apply` of the backfill is intentionally left to a human after reviewing the dry-run (§5 "eyeball before committing").
