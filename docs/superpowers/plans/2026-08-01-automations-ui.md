# Automations UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a first-class Automations area (`/automations`) — a hub + a Forum Mentions detail page with a results inbox — on top of the already-merged forum-mentions engine, with `Automation` + client opt-in as the product model.

**Architecture:** `Automation` becomes the product object (owns schedule, skill, enrolled clients, digest). A new `tickAutomations()` scheduler pass fans out over enrolled clients by reusing the merged fan-out logic (extracted as `runAutomation`). The UI is operator-first: a hub list + a 3-tab detail (Results inbox / Clients enrollment / Settings). The merged `ScheduledSkill.ALL_ACTIVE_CLIENTS` path is reverted.

**Tech Stack:** Next.js 16 (App Router, server components + server actions), React 19, Prisma 7 (PostgreSQL), node-cron, Jest (ts-jest), shadcn/ui, Zustand-free (server-action + `useTransition`), Tailwind v4.

## Global Constraints

- Path alias `@/*` → `src/*`. TS strict. Import Prisma types from `@prisma/client`.
- All new server actions call `requireAdminOrManager()` (from `@/lib/agents/auth`).
- **Never auto-post/comment on a client's behalf** (carried from the engine spec).
- Migrations run against the shared VPS DB via `npx prisma migrate dev --name <name>`; additive only (no drops). Run `npx prisma generate` after, before `tsc`.
- Commit prefixes: `feat(automations):`, `fix:`, `chore:`, `test:`. Trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. **Never push** without explicit approval; local commits fine.
- Cheap checks between tasks: `npx tsc --noEmit`, `npm run lint`, `npx jest <path>`.
- UI: verify light **and** dark on the user's `npm run dev` — do NOT auto-start the dev server (user preference).
- Sentence case in UI copy. Use `oklch`/semantic tokens, never `rgba(255,255,255,x)`.
- Single Railway instance caveat (the automations tick shares the process).

---

## File Structure

**Created:**
- `src/lib/automations/scheduler.ts` — `runAutomation()`, `tickAutomations()`.
- `src/lib/automations/__tests__/run-automation.test.ts`
- `src/actions/automations.ts` — all automation + mention server actions.
- `src/actions/__tests__/automations.test.ts`
- `src/app/(dashboard)/automations/page.tsx` — hub.
- `src/app/(dashboard)/automations/[key]/page.tsx` — detail shell (tabs).
- `src/components/automations/AutomationsHub.tsx`
- `src/components/automations/AutomationDetailTabs.tsx`
- `src/components/automations/MentionInbox.tsx` — Results tab.
- `src/components/automations/MentionCard.tsx`
- `src/components/automations/AutomationClientsPanel.tsx` — Clients tab.
- `src/components/automations/AutomationSettingsPanel.tsx` — Settings tab.

**Modified:**
- `prisma/schema.prisma` — `Automation`, `AutomationClient`, `MentionStatus`, `ForumMention.status` + inverse relations.
- `src/lib/scheduler.ts` — register `tickAutomations` cron.
- `src/lib/agents/skills/scheduler.ts` — remove `ALL_ACTIVE_CLIENTS` branch + `runFanOutSchedule`.
- `src/actions/agents/scheduled-skills.ts` — revert fan-out fields.
- `src/components/agents/SkillSchedulesPanel.tsx` — revert scope/digest controls.
- `src/components/shared/sidebar.tsx` — add Automations nav item.
- `scripts/seed-forum-mentions-skill.ts` — seed an `Automation` instead of a fan-out `ScheduledSkill` (local script, not committed).

---

## Task 1: Schema — Automation, AutomationClient, MentionStatus

**Files:**
- Modify: `prisma/schema.prisma`
- Migration: generated

**Interfaces:**
- Produces: models `Automation`, `AutomationClient`; enum `MentionStatus`; `ForumMention.status`.

- [ ] **Step 1: Add models + enum to `prisma/schema.prisma`** (near `ForumMention`)

```prisma
enum MentionStatus {
  NEW
  ENGAGED
  DISMISSED
}

model Automation {
  id            String    @id @default(cuid())
  key           String    @unique
  name          String
  description   String?
  skillId       String
  cronExpr      String
  enabled       Boolean   @default(false)
  digestChannel String?
  input         Json?
  nextRunAt     DateTime?
  lastRunAt     DateTime?
  lastRunOk     Boolean?
  lastRunError  String?
  createdById   String
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt
  skill         Skill              @relation(fields: [skillId], references: [id])
  createdBy     User               @relation("AutomationCreator", fields: [createdById], references: [id])
  clients       AutomationClient[]

  @@index([enabled, nextRunAt])
}

model AutomationClient {
  id              String   @id @default(cuid())
  automationId    String
  clientAccountId String
  enabled         Boolean  @default(true)
  createdAt       DateTime @default(now())
  automation      Automation    @relation(fields: [automationId], references: [id], onDelete: Cascade)
  clientAccount   ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)

  @@unique([automationId, clientAccountId])
  @@index([automationId, enabled])
}
```

- [ ] **Step 2: Add `status` to `ForumMention` + inverse relations**

In `model ForumMention`, add after `taskId`:
```prisma
  status          MentionStatus @default(NEW)
```
Add `automations Automation[]` to `model Skill`, `automationClients AutomationClient[]` to `model ClientAccount`, and `automationsCreated Automation[] @relation("AutomationCreator")` to `model User`.

- [ ] **Step 3: Create the migration**

Run: `npx prisma migrate dev --name automations`
Expected: migration created + applied; `✔ Generated Prisma Client`.

- [ ] **Step 4: Verify types compile**

Run: `npx prisma generate && npx tsc --noEmit`
Expected: TSC_EXIT 0.

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(automations): schema — Automation, AutomationClient, MentionStatus"
```

---

## Task 2: Engine — runAutomation + tickAutomations

**Files:**
- Create: `src/lib/automations/scheduler.ts`, `src/lib/automations/__tests__/run-automation.test.ts`
- Modify: `src/lib/scheduler.ts`

**Interfaces:**
- Consumes: `executeSkill` (`@/lib/agents/skills/executor`), `computeNextRun` (`@/lib/agents/skills/scheduler`), `notifyDiscord` (`@/lib/notifications/discord`).
- Produces:
  - `runAutomation(automation: DueAutomation, now: Date): Promise<{ ran: number; failed: number }>`
  - `tickAutomations(): Promise<{ ran: number; failed: number }>`
  - `DueAutomation = Prisma.AutomationGetPayload<{ include: { skill: { select: { id: true; name: true } } } }>`

- [ ] **Step 1: Write the failing test**

Create `src/lib/automations/__tests__/run-automation.test.ts`:

```typescript
const findEnrollments = jest.fn()
const createRun = jest.fn()
const updateAutomation = jest.fn()
const notifyDiscord = jest.fn()
const executeSkill = jest.fn()

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    automationClient: { findMany: (...a: unknown[]) => findEnrollments(...a) },
    skillRun: { create: (...a: unknown[]) => createRun(...a) },
    automation: { update: (...a: unknown[]) => updateAutomation(...a) },
  },
}))
jest.mock('@/lib/agents/skills/executor', () => ({ executeSkill: (...a: unknown[]) => executeSkill(...a) }))
jest.mock('@/lib/notifications/discord', () => ({ notifyDiscord: (...a: unknown[]) => notifyDiscord(...a) }))

import { runAutomation } from '../scheduler'

beforeEach(() => jest.clearAllMocks())

const automation = {
  id: 'a1',
  cronExpr: '0 18 * * *',
  skillId: 'sk1',
  digestChannel: 'forum-mentions',
  input: { serpProvider: 'MCP_SCRAPER' },
  skill: { id: 'sk1', name: 'forum_mentions_finder' },
}

it('fans out one run per ENROLLED + eligible client only', async () => {
  findEnrollments.mockResolvedValue([
    { clientAccount: { id: 'c1', businessName: 'A' } },
    { clientAccount: { id: 'c2', businessName: 'B' } },
  ])
  createRun.mockImplementation(({ data }: { data: { clientAccountId: string } }) =>
    Promise.resolve({ id: `run-${data.clientAccountId}` }),
  )
  executeSkill.mockResolvedValue({ success: true, result: '1 new thread' })

  const out = await runAutomation(automation as never, new Date('2026-08-01T02:00:00Z'))

  expect(findEnrollments).toHaveBeenCalledTimes(1)
  expect(createRun).toHaveBeenCalledTimes(2)
  expect(createRun.mock.calls[0][0].data.clientAccountId).toBe('c1')
  expect(out.ran).toBe(2)
})

it('claims the automation (advances nextRunAt) before running the batch', async () => {
  findEnrollments.mockResolvedValue([{ clientAccount: { id: 'c1', businessName: 'A' } }])
  createRun.mockResolvedValue({ id: 'r1' })
  executeSkill.mockResolvedValue({ success: true, result: 'ok' })

  await runAutomation(automation as never, new Date('2026-08-01T02:00:00Z'))

  expect(updateAutomation.mock.calls[0][0].data.nextRunAt).toBeInstanceOf(Date)
  expect(updateAutomation.mock.invocationCallOrder[0]).toBeLessThan(
    executeSkill.mock.invocationCallOrder[0],
  )
})

it('posts exactly one digest to the configured channel', async () => {
  findEnrollments.mockResolvedValue([{ clientAccount: { id: 'c1', businessName: 'A' } }])
  createRun.mockResolvedValue({ id: 'r1' })
  executeSkill.mockResolvedValue({ success: true, result: '2 new threads' })

  await runAutomation(automation as never, new Date())

  expect(notifyDiscord).toHaveBeenCalledTimes(1)
  expect(notifyDiscord.mock.calls[0][0]).toBe('forum-mentions')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/automations/__tests__/run-automation.test.ts`
Expected: FAIL — `Cannot find module '../scheduler'`.

- [ ] **Step 3: Write `src/lib/automations/scheduler.ts`**

```typescript
import prisma from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import { executeSkill } from '@/lib/agents/skills/executor'
import { computeNextRun } from '@/lib/agents/skills/scheduler'
import { notifyDiscord, type DiscordChannelKey } from '@/lib/notifications/discord'

const FANOUT_CONCURRENCY = 3

export type DueAutomation = Prisma.AutomationGetPayload<{
  include: { skill: { select: { id: true; name: true } } }
}>

// Run one automation: fan out over its ENROLLED + eligible clients (Active,
// non-empty aiContext), one SkillRun each, then one digest from the run
// summaries. Claims the row (advances nextRunAt) BEFORE the batch so a long
// batch can't be double-fired by the next per-minute tick.
export async function runAutomation(
  automation: DueAutomation,
  now: Date,
): Promise<{ ran: number; failed: number }> {
  await prisma.automation.update({
    where: { id: automation.id },
    data: { nextRunAt: computeNextRun(automation.cronExpr, now), lastRunAt: now },
  })

  const enrollments = await prisma.automationClient.findMany({
    where: {
      automationId: automation.id,
      enabled: true,
      clientAccount: { status: 'ACTIVE', aiContext: { not: null }, NOT: { aiContext: '' } },
    },
    select: { clientAccount: { select: { id: true, businessName: true } } },
  })
  const clients = enrollments.map((e) => e.clientAccount)

  const baseInput = (automation.input ?? {}) as Record<string, unknown>
  const summaries: string[] = []
  let ran = 0
  let failed = 0

  for (let i = 0; i < clients.length; i += FANOUT_CONCURRENCY) {
    const batch = clients.slice(i, i + FANOUT_CONCURRENCY)
    const results = await Promise.all(
      batch.map(async (c) => {
        try {
          const run = await prisma.skillRun.create({
            data: {
              clientAccountId: c.id,
              skillId: automation.skillId,
              skillName: automation.skill.name,
              input: {
                ...baseInput,
                clientAccountId: c.id,
                clientName: c.businessName,
              } as Prisma.InputJsonValue,
              status: 'QUEUED',
            },
          })
          const out = await executeSkill(run.id, { forceSystemDefault: true })
          const summary =
            typeof out.result === 'string' ? out.result : out.success ? 'done' : (out.error ?? 'failed')
          return { name: c.businessName, ok: out.success, summary }
        } catch (e) {
          return { name: c.businessName, ok: false, summary: e instanceof Error ? e.message : String(e) }
        }
      }),
    )
    for (const r of results) {
      if (r.ok) ran += 1
      else failed += 1
      summaries.push(`**${r.name}** — ${r.summary}`)
    }
  }

  await prisma.automation.update({
    where: { id: automation.id },
    data: {
      lastRunOk: failed === 0,
      lastRunError: failed === 0 ? null : `${failed} client run(s) failed`,
    },
  })

  if (automation.digestChannel) {
    const body =
      summaries.length === 0
        ? `Scan ran — no enrolled clients with context today.`
        : `Daily scan — ${ran} client run(s), ${failed} failed.\n\n${summaries.join('\n')}`
    await notifyDiscord(automation.digestChannel as DiscordChannelKey, { content: body.slice(0, 1900) })
  }

  return { ran, failed }
}

// Per-minute pass: run every enabled automation whose nextRunAt has passed.
export async function tickAutomations(): Promise<{ ran: number; failed: number }> {
  const now = new Date()
  const due = await prisma.automation.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    take: 20,
    include: { skill: { select: { id: true, name: true } } },
  })

  let ran = 0
  let failed = 0
  for (const automation of due) {
    try {
      const out = await runAutomation(automation, now)
      ran += out.ran
      failed += out.failed
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`[automations] tick failed for ${automation.id}:`, msg)
      try {
        await prisma.automation.update({
          where: { id: automation.id },
          data: { nextRunAt: computeNextRun(automation.cronExpr, new Date()), lastRunOk: false, lastRunError: msg },
        })
      } catch { /* ignore */ }
      failed += 1
    }
  }
  return { ran, failed }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/lib/automations/__tests__/run-automation.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Register the tick in `src/lib/scheduler.ts`**

Add import near the top:
```typescript
import { tickAutomations } from "@/lib/automations/scheduler";
```
Add a cron block after the existing skill-tick `cron.schedule("* * * * *", ...)`:
```typescript
  cron.schedule("* * * * *", async () => {
    try {
      const result = await tickAutomations();
      if (result.ran > 0 || result.failed > 0) {
        console.log(`[Scheduler] Automations tick: ran=${result.ran}, failed=${result.failed}`);
      }
    } catch (err) {
      console.error("[Scheduler] tickAutomations failed:", err);
    }
  });
```

- [ ] **Step 6: Verify compile + commit**

Run: `npx tsc --noEmit`
Expected: TSC_EXIT 0.

```bash
git add src/lib/automations src/lib/scheduler.ts
git commit -m "feat(automations): runAutomation + tickAutomations engine"
```

---

## Task 3: Revert the ScheduledSkill fan-out (dead-code cleanup)

**Files:**
- Modify: `src/lib/agents/skills/scheduler.ts`, `src/actions/agents/scheduled-skills.ts`, `src/components/agents/SkillSchedulesPanel.tsx`

**Interfaces:**
- Produces: `tickScheduledSkills` no longer branches on `targetScope`; `createScheduledSkill` no longer accepts fan-out fields; `runFanOutSchedule` removed.

- [ ] **Step 1: Remove `runFanOutSchedule` + the tick branch in `src/lib/agents/skills/scheduler.ts`**

Delete the entire `runFanOutSchedule` function and its `FANOUT_CONCURRENCY`/`DueSchedule` types and the `notifyDiscord`/`Prisma` imports it added. In `tickScheduledSkills`, delete the block:
```typescript
    if (sched.targetScope === 'ALL_ACTIVE_CLIENTS') {
      try {
        const out = await runFanOutSchedule(sched, now)
        ran += out.ran
        failed += out.failed
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error(`[scheduler] fan-out failed for ${sched.id}:`, msg)
        failed += 1
      }
      continue
    }
```
so the loop goes straight into the single-client `try { const run = await prisma.skillRun.create(...` path.

- [ ] **Step 2: Revert `createScheduledSkill` in `src/actions/agents/scheduled-skills.ts`**

Restore the schema + create call to single-client only:
```typescript
const createSchema = z.object({
  name: z.string().min(1).max(120),
  skillId: z.string().min(1),
  clientId: z.string().min(1),
  cronExpr: z.string().min(1).max(120),
  input: z.record(z.string(), z.unknown()).optional(),
})
```
Change the signature back to `data: z.infer<typeof createSchema>`, remove the `targetScope` guard, and in `prisma.scheduledSkill.create` drop `targetScope`/`postDigest`/`digestChannel` and set `clientId: parsed.clientId`. (The dormant columns stay in the DB; we simply stop writing them.)

- [ ] **Step 3: Revert `SkillSchedulesPanel.tsx`**

Remove the `targetScope`/`postDigest` state, the scope `<select>`, the conditional client-vs-digest block, and the digest `Switch`; restore the original single-client picker and the original `createScheduledSkill({ name, skillId, clientId, cronExpr, input })` call. Keep the `ScheduleRow.client` type as `{ id: string; name: string } | null` and the null-tolerant badge (harmless, and single-client rows always have a client).

- [ ] **Step 4: Verify compile + tests**

Run: `npx tsc --noEmit && npx jest src/lib/agents/skills`
Expected: TSC_EXIT 0; the old `fanout.test.ts` will now fail to import `runFanOutSchedule` — **delete it**: `git rm src/lib/agents/skills/__tests__/fanout.test.ts`. Re-run: existing scheduler tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agents/skills/scheduler.ts src/actions/agents/scheduled-skills.ts src/components/agents/SkillSchedulesPanel.tsx
git rm src/lib/agents/skills/__tests__/fanout.test.ts
git commit -m "chore(automations): revert ScheduledSkill fan-out (moved to Automation)"
```

---

## Task 4: Server actions — automations.ts

**Files:**
- Create: `src/actions/automations.ts`, `src/actions/__tests__/automations.test.ts`

**Interfaces:**
- Produces (all `'use server'`, `requireAdminOrManager()` first):
  - `listAutomations(): Promise<AutomationRow[]>`
  - `getAutomation(key: string)` → automation + counts
  - `toggleAutomation(id: string, enabled: boolean)`
  - `updateAutomationSettings(id, { cronExpr, digestChannel, input })`
  - `setAutomationClientEnrollment(automationId, clientAccountId, enabled)`
  - `listMentions(automationId, filters)` → ForumMention rows
  - `setMentionStatus(mentionId, status)` → sets status (+ respondedAt on ENGAGED)
  - `createTaskFromMention(mentionId)` → creates a task, stamps taskId

- [ ] **Step 1: Write the failing test**

Create `src/actions/__tests__/automations.test.ts`:

```typescript
const updateMention = jest.fn()
const upsertEnrollment = jest.fn()

jest.mock('@/lib/agents/auth', () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u1' }) }))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
// Cut the heavy executor import chain that automations.ts pulls in via the scheduler.
jest.mock('@/lib/agents/skills/scheduler', () => ({ computeNextRun: () => new Date(), isValidCronExpr: () => true }))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    forumMention: { update: (...a: unknown[]) => updateMention(...a) },
    automationClient: { upsert: (...a: unknown[]) => upsertEnrollment(...a) },
  },
}))

import { setMentionStatus, setAutomationClientEnrollment } from '../automations'

beforeEach(() => jest.clearAllMocks())

it('setMentionStatus ENGAGED stamps respondedAt', async () => {
  updateMention.mockResolvedValue({ id: 'm1', status: 'ENGAGED' })
  await setMentionStatus('m1', 'ENGAGED')
  const arg = updateMention.mock.calls[0][0]
  expect(arg.where).toEqual({ id: 'm1' })
  expect(arg.data.status).toBe('ENGAGED')
  expect(arg.data.respondedAt).toBeInstanceOf(Date)
})

it('setMentionStatus DISMISSED does not stamp respondedAt', async () => {
  updateMention.mockResolvedValue({ id: 'm1', status: 'DISMISSED' })
  await setMentionStatus('m1', 'DISMISSED')
  expect(updateMention.mock.calls[0][0].data.respondedAt).toBeUndefined()
})

it('setAutomationClientEnrollment upserts the join row', async () => {
  upsertEnrollment.mockResolvedValue({ id: 'e1' })
  await setAutomationClientEnrollment('a1', 'c1', true)
  const arg = upsertEnrollment.mock.calls[0][0]
  expect(arg.where).toEqual({ automationId_clientAccountId: { automationId: 'a1', clientAccountId: 'c1' } })
  expect(arg.create).toMatchObject({ automationId: 'a1', clientAccountId: 'c1', enabled: true })
  expect(arg.update).toEqual({ enabled: true })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/actions/__tests__/automations.test.ts`
Expected: FAIL — `Cannot find module '../automations'`.

- [ ] **Step 3: Write `src/actions/automations.ts`**

```typescript
'use server'

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { computeNextRun, isValidCronExpr } from '@/lib/agents/skills/scheduler'
import type { MentionStatus, Prisma } from '@prisma/client'

const startOfToday = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

export async function listAutomations() {
  await requireAdminOrManager()
  const rows = await prisma.automation.findMany({ orderBy: { createdAt: 'asc' } })
  const today = startOfToday()
  return Promise.all(
    rows.map(async (a) => {
      const newToday = await prisma.forumMention.count({
        where: {
          status: 'NEW',
          foundAt: { gte: today },
          clientAccount: { automationClients: { some: { automationId: a.id, enabled: true } } },
        },
      })
      return { ...a, newToday }
    }),
  )
}

export async function getAutomation(key: string) {
  await requireAdminOrManager()
  return prisma.automation.findUnique({
    where: { key },
    include: { skill: { select: { id: true, name: true, displayName: true } }, _count: { select: { clients: true } } },
  })
}

export async function toggleAutomation(id: string, enabled: boolean) {
  await requireAdminOrManager()
  const a = await prisma.automation.findUniqueOrThrow({ where: { id } })
  await prisma.automation.update({
    where: { id },
    // On enable, (re)compute nextRunAt so we don't fire a backlog.
    data: { enabled, ...(enabled ? { nextRunAt: computeNextRun(a.cronExpr) } : {}) },
  })
  revalidatePath('/automations')
  return { ok: true }
}

export async function updateAutomationSettings(
  id: string,
  data: { cronExpr?: string; digestChannel?: string | null; input?: Record<string, unknown> },
) {
  await requireAdminOrManager()
  if (data.cronExpr && !isValidCronExpr(data.cronExpr)) {
    return { ok: false, error: `Invalid cron expression: "${data.cronExpr}"` }
  }
  await prisma.automation.update({
    where: { id },
    data: {
      ...(data.cronExpr ? { cronExpr: data.cronExpr, nextRunAt: computeNextRun(data.cronExpr) } : {}),
      ...(data.digestChannel !== undefined ? { digestChannel: data.digestChannel } : {}),
      ...(data.input !== undefined ? { input: data.input as Prisma.InputJsonValue } : {}),
    },
  })
  revalidatePath('/automations')
  return { ok: true }
}

export async function setAutomationClientEnrollment(
  automationId: string,
  clientAccountId: string,
  enabled: boolean,
) {
  await requireAdminOrManager()
  await prisma.automationClient.upsert({
    where: { automationId_clientAccountId: { automationId, clientAccountId } },
    create: { automationId, clientAccountId, enabled },
    update: { enabled },
  })
  revalidatePath('/automations')
  return { ok: true }
}

export async function listAutomationClients(automationId: string) {
  await requireAdminOrManager()
  const [clients, enrollments] = await Promise.all([
    prisma.clientAccount.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, businessName: true, aiContext: true },
      orderBy: { businessName: 'asc' },
    }),
    prisma.automationClient.findMany({ where: { automationId }, select: { clientAccountId: true, enabled: true } }),
  ])
  const enrolledMap = new Map(enrollments.map((e) => [e.clientAccountId, e.enabled]))
  return clients.map((c) => ({
    id: c.id,
    businessName: c.businessName,
    hasContext: !!c.aiContext && c.aiContext.trim().length > 0,
    enrolled: enrolledMap.get(c.id) ?? false,
  }))
}

export async function listMentions(
  automationId: string,
  filters: { status?: MentionStatus; clientAccountId?: string; platform?: string } = {},
) {
  await requireAdminOrManager()
  return prisma.forumMention.findMany({
    where: {
      status: filters.status,
      platform: filters.platform,
      clientAccountId: filters.clientAccountId,
      clientAccount: { automationClients: { some: { automationId, enabled: true } } },
    },
    orderBy: { foundAt: 'desc' },
    take: 200,
    include: { clientAccount: { select: { id: true, businessName: true } } },
  })
}

export async function setMentionStatus(mentionId: string, status: MentionStatus) {
  await requireAdminOrManager()
  await prisma.forumMention.update({
    where: { id: mentionId },
    data: { status, ...(status === 'ENGAGED' ? { respondedAt: new Date() } : {}) },
  })
  revalidatePath('/automations')
  return { ok: true }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/actions/__tests__/automations.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Add `createTaskFromMention` (reuses the existing task creator)**

Append to `src/actions/automations.ts`. First check the export name in `src/actions/tasks.ts` (`grep -n "export async function createTask" src/actions/tasks.ts`) and match it. Resolve the mention's client → its project (`Project.clientAccountId` is unique) → first subproject → first column, then create the task and stamp `taskId`:

```typescript
export async function createTaskFromMention(mentionId: string) {
  const { userId } = await requireAdminOrManager()
  const m = await prisma.forumMention.findUniqueOrThrow({
    where: { id: mentionId },
    include: { clientAccount: { select: { id: true, businessName: true, project: { select: { id: true } } } } },
  })
  const projectId = m.clientAccount.project?.id
  if (!projectId) return { ok: false, error: 'This client has no linked project.' }
  const subproject = await prisma.subproject.findFirst({
    where: { projectId },
    orderBy: { position: 'asc' },
    select: { id: true, columns: { orderBy: { position: 'asc' }, take: 1, select: { id: true } } },
  })
  if (!subproject?.columns[0]) return { ok: false, error: 'No board/column to place the task.' }
  const task = await prisma.task.create({
    data: {
      title: `${m.clientAccount.businessName} — forum thread to review`,
      description: `${m.platform} · ${m.threadUrl}\n\n> ${m.snippet}`,
      projectId,
      subprojectId: subproject.id,
      columnId: subproject.columns[0].id,
      priority: 'MEDIUM',
      position: 0,
      createdById: userId,
    },
  })
  await prisma.forumMention.update({ where: { id: mentionId }, data: { taskId: task.id } })
  revalidatePath('/automations')
  return { ok: true, taskId: task.id }
}
```
Verify `Task`'s required fields + the creator field name against `schema.prisma` (`grep -n "model Task" -A40 prisma/schema.prisma`) — the creator relation may be `createdById`, `creatorId`, or `authorId`; rename to match and add any other non-nullable field this omits before running.

- [ ] **Step 6: Verify compile + commit**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

```bash
git add src/actions/automations.ts src/actions/__tests__/automations.test.ts
git commit -m "feat(automations): server actions (list/toggle/enroll/mentions)"
```

---

## Task 5: Nav + hub page

**Files:**
- Modify: `src/components/shared/sidebar.tsx`
- Create: `src/app/(dashboard)/automations/page.tsx`, `src/components/automations/AutomationsHub.tsx`

**Interfaces:**
- Consumes: `listAutomations`, `toggleAutomation`.

- [ ] **Step 1: Add the sidebar item**

In `src/components/shared/sidebar.tsx`, in the AI-features array (near the `Skills` item at line ~262), add — importing an icon like `Workflow` from `lucide-react` at the top:
```typescript
    { title: "Automations", href: "/automations", icon: Workflow },
```

- [ ] **Step 2: Write the hub component `src/components/automations/AutomationsHub.tsx`**

```tsx
'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { Switch } from '@/components/ui/switch'
import { Card } from '@/components/ui/card'
import { toggleAutomation } from '@/actions/automations'
import { formatDistanceToNow } from 'date-fns'

type Row = {
  id: string; key: string; name: string; description: string | null
  enabled: boolean; nextRunAt: Date | null; lastRunAt: Date | null; newToday: number
}

export function AutomationsHub({ automations }: { automations: Row[] }) {
  const router = useRouter()
  const [pending, start] = useTransition()

  const onToggle = (id: string, enabled: boolean) =>
    start(async () => { await toggleAutomation(id, enabled); router.refresh() })

  if (automations.length === 0) {
    return <p className="text-sm text-muted-foreground">No automations yet.</p>
  }
  return (
    <div className="space-y-3">
      {automations.map((a) => (
        <Card key={a.id} className="!py-0 overflow-hidden">
          <div className="flex items-center gap-4 p-4">
            <Link href={`/automations/${a.key}`} className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm truncate">{a.name}</span>
                <span className={`h-2 w-2 rounded-full ${a.enabled ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`} />
              </div>
              {a.description && <p className="text-[12px] text-muted-foreground truncate">{a.description}</p>}
              <p className="text-[11px] text-muted-foreground mt-1">
                {a.lastRunAt ? `Last run ${formatDistanceToNow(new Date(a.lastRunAt), { addSuffix: true })}` : 'Never run'}
                {a.enabled && a.nextRunAt ? ` · next ${formatDistanceToNow(new Date(a.nextRunAt), { addSuffix: true })}` : ''}
                {a.newToday > 0 ? ` · ${a.newToday} new today` : ''}
              </p>
            </Link>
            <Switch checked={a.enabled} disabled={pending} onCheckedChange={(v) => onToggle(a.id, v)} />
          </div>
        </Card>
      ))}
    </div>
  )
}
```

- [ ] **Step 3: Write the hub page `src/app/(dashboard)/automations/page.tsx`**

```tsx
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { listAutomations } from '@/actions/automations'
import { AutomationsHub } from '@/components/automations/AutomationsHub'

export const dynamic = 'force-dynamic'

export default async function AutomationsPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') redirect('/dashboard')

  const automations = await listAutomations()
  return (
    <div className="mx-auto w-full max-w-[900px] p-4 sm:p-6 lg:p-8 space-y-6">
      <div>
        <h1 className="text-[24px] font-bold tracking-tight">Automations</h1>
        <p className="text-sm text-muted-foreground">Background agents that surface work for the team to act on.</p>
      </div>
      <AutomationsHub automations={automations} />
    </div>
  )
}
```

- [ ] **Step 4: Verify compile + lint + browser**

Run: `npx tsc --noEmit && npm run lint` → no errors.
On `npm run dev`, open `/automations`: the Forum Mentions row renders, toggle flips, dark + light both clean.

- [ ] **Step 5: Commit**

```bash
git add src/components/shared/sidebar.tsx "src/app/(dashboard)/automations/page.tsx" src/components/automations/AutomationsHub.tsx
git commit -m "feat(automations): nav item + hub page"
```

---

## Task 6: Detail shell + Results inbox

**Files:**
- Create: `src/app/(dashboard)/automations/[key]/page.tsx`, `src/components/automations/AutomationDetailTabs.tsx`, `src/components/automations/MentionInbox.tsx`, `src/components/automations/MentionCard.tsx`

**Interfaces:**
- Consumes: `getAutomation`, `listMentions`, `setMentionStatus`, `createTaskFromMention`, `listAutomationClients` (for the filter).

- [ ] **Step 1: Write `MentionCard.tsx`**

```tsx
'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'
import { ExternalLink, Check, X, Sparkles } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { setMentionStatus, createTaskFromMention } from '@/actions/automations'
import { formatDistanceToNow } from 'date-fns'

type Mention = {
  id: string; platform: string; threadUrl: string; snippet: string
  service: string | null; city: string | null; foundAt: Date; status: string
  clientAccount: { businessName: string }
}

export function MentionCard({ mention, onChange }: { mention: Mention; onChange: () => void }) {
  const [pending, start] = useTransition()
  const isReddit = mention.platform === 'REDDIT'

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const res = await fn()
      if (!res.ok) return toast.error(res.error ?? 'Failed')
      onChange()
    })

  return (
    <Card className="!py-0 overflow-hidden">
      <div className="p-4">
        <div className="flex items-center gap-2 flex-wrap mb-2">
          <span className="text-[13px] font-medium">{mention.clientAccount.businessName}</span>
          <span className="text-[12px] text-muted-foreground">
            {isReddit ? 'Reddit' : 'Facebook group'} · {formatDistanceToNow(new Date(mention.foundAt), { addSuffix: true })}
          </span>
          {mention.service && (
            <span className="ml-auto text-[11px] font-medium bg-primary/12 text-primary ring-1 ring-inset ring-primary/25 px-2 py-0.5 rounded-full">
              {mention.service}
            </span>
          )}
        </div>
        <p className="text-[14px] leading-relaxed mb-2">{mention.snippet}</p>
        {mention.city && (
          <p className="text-[12px] text-muted-foreground flex items-center gap-1.5 mb-3">
            <Sparkles className="h-3.5 w-3.5" /> matched in {mention.city}
          </p>
        )}
        <div className="flex gap-2 flex-wrap">
          <Button asChild size="sm" variant="outline" className="h-8 text-xs">
            <a href={mention.threadUrl} target="_blank" rel="noopener noreferrer">
              Open thread <ExternalLink className="h-3.5 w-3.5 ml-1" />
            </a>
          </Button>
          {mention.status !== 'ENGAGED' && (
            <Button size="sm" variant="outline" disabled={pending}
              className="h-8 text-xs text-emerald-600 border-emerald-500/40"
              onClick={() => act(() => setMentionStatus(mention.id, 'ENGAGED'))}>
              Mark engaged <Check className="h-3.5 w-3.5 ml-1" />
            </Button>
          )}
          {mention.status !== 'DISMISSED' && (
            <Button size="sm" variant="ghost" disabled={pending}
              className="h-8 text-xs text-muted-foreground"
              onClick={() => act(() => setMentionStatus(mention.id, 'DISMISSED'))}>
              Dismiss <X className="h-3.5 w-3.5 ml-1" />
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={pending} className="h-8 text-xs"
            onClick={() => act(async () => {
              const r = await createTaskFromMention(mention.id)
              if (r.ok) toast.success('Task created')
              return r
            })}>
            Create task
          </Button>
        </div>
      </div>
    </Card>
  )
}
```

- [ ] **Step 2: Write `MentionInbox.tsx` (Results tab, with filters + client-side refresh)**

```tsx
'use client'

import { useEffect, useState, useTransition, useCallback } from 'react'
import { MentionCard } from './MentionCard'
import { listMentions } from '@/actions/automations'

type Mention = Awaited<ReturnType<typeof listMentions>>[number]
const STATUSES = ['NEW', 'ENGAGED', 'DISMISSED'] as const

export function MentionInbox({ automationId }: { automationId: string }) {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('NEW')
  const [rows, setRows] = useState<Mention[]>([])
  const [pending, start] = useTransition()

  const load = useCallback(() => {
    start(async () => setRows(await listMentions(automationId, { status })))
  }, [automationId, status])

  useEffect(() => { load() }, [load])

  return (
    <div className="space-y-3">
      <div className="flex gap-1.5">
        {STATUSES.map((s) => (
          <button key={s} onClick={() => setStatus(s)}
            className={`text-xs px-3 py-1.5 rounded-md ring-1 ring-inset transition-colors ${
              status === s ? 'bg-primary/12 text-primary ring-primary/25' : 'ring-border/60 text-muted-foreground hover:bg-muted/40'
            }`}>
            {s === 'NEW' ? 'New' : s === 'ENGAGED' ? 'Engaged' : 'Dismissed'}
          </button>
        ))}
      </div>
      {pending && rows.length === 0 ? (
        <p className="text-sm text-muted-foreground py-6 text-center">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground py-6 text-center">Nothing here.</p>
      ) : (
        <div className="space-y-3">
          {rows.map((m) => <MentionCard key={m.id} mention={m} onChange={load} />)}
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 3: Write `AutomationDetailTabs.tsx` (client tab switcher — no `display:none` streaming issue since it's post-hydration state)**

```tsx
'use client'

import { useState } from 'react'
import { MentionInbox } from './MentionInbox'
import { AutomationClientsPanel } from './AutomationClientsPanel'
import { AutomationSettingsPanel } from './AutomationSettingsPanel'

type Automation = { id: string; cronExpr: string; digestChannel: string | null; skill: { displayName: string | null; name: string } | null }
const TABS = ['Results', 'Clients', 'Settings'] as const

export function AutomationDetailTabs({ automation }: { automation: Automation }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Results')
  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b border-border/60">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`text-sm px-3 py-2 ${tab === t ? 'font-medium border-b-2 border-foreground' : 'text-muted-foreground'}`}>
            {t}
          </button>
        ))}
      </div>
      {tab === 'Results' && <MentionInbox automationId={automation.id} />}
      {tab === 'Clients' && <AutomationClientsPanel automationId={automation.id} />}
      {tab === 'Settings' && <AutomationSettingsPanel automation={automation} />}
    </div>
  )
}
```

- [ ] **Step 4: Write the detail page `src/app/(dashboard)/automations/[key]/page.tsx`**

```tsx
import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { getAutomation } from '@/actions/automations'
import { AutomationDetailTabs } from '@/components/automations/AutomationDetailTabs'

export const dynamic = 'force-dynamic'

export default async function AutomationDetailPage({ params }: { params: Promise<{ key: string }> }) {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') redirect('/dashboard')

  const { key } = await params
  const automation = await getAutomation(key)
  if (!automation) notFound()

  return (
    <div className="mx-auto w-full max-w-[900px] p-4 sm:p-6 lg:p-8 space-y-5">
      <div>
        <h1 className="text-[22px] font-bold tracking-tight">{automation.name}</h1>
        {automation.description && <p className="text-sm text-muted-foreground">{automation.description}</p>}
      </div>
      <AutomationDetailTabs automation={automation} />
    </div>
  )
}
```

- [ ] **Step 5: Verify compile (Clients/Settings panels come next — stub-import will fail tsc; create them in Tasks 7-8 before running tsc). Commit after Task 8.**

Proceed to Task 7 and 8; run `npx tsc --noEmit` at the end of Task 8, then commit Tasks 6-8 together.

---

## Task 7: Clients enrollment tab

**Files:**
- Create: `src/components/automations/AutomationClientsPanel.tsx`

**Interfaces:**
- Consumes: `listAutomationClients`, `setAutomationClientEnrollment`.

- [ ] **Step 1: Write `AutomationClientsPanel.tsx`**

```tsx
'use client'

import { useEffect, useState, useTransition, useCallback } from 'react'
import { toast } from 'sonner'
import { AlertTriangle } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { listAutomationClients, setAutomationClientEnrollment } from '@/actions/automations'

type Row = { id: string; businessName: string; hasContext: boolean; enrolled: boolean }

export function AutomationClientsPanel({ automationId }: { automationId: string }) {
  const [rows, setRows] = useState<Row[]>([])
  const [, start] = useTransition()

  const load = useCallback(() => {
    start(async () => setRows(await listAutomationClients(automationId)))
  }, [automationId])
  useEffect(() => { load() }, [load])

  const toggle = (clientAccountId: string, enabled: boolean) =>
    start(async () => {
      const res = await setAutomationClientEnrollment(automationId, clientAccountId, enabled)
      if (!res.ok) return toast.error('Failed')
      setRows((rs) => rs.map((r) => (r.id === clientAccountId ? { ...r, enrolled: enabled } : r)))
    })

  return (
    <div className="divide-y divide-border/50 rounded-lg border border-border/60">
      {rows.map((r) => (
        <div key={r.id} className="flex items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <span className="text-sm font-medium">{r.businessName}</span>
            {!r.hasContext && (
              <span className="ml-2 inline-flex items-center gap-1 text-[11px] text-amber-600">
                <AlertTriangle className="h-3 w-3" /> No AI context
              </span>
            )}
          </div>
          <Switch checked={r.enrolled} disabled={!r.hasContext} onCheckedChange={(v) => toggle(r.id, v)} />
        </div>
      ))}
      {rows.length === 0 && <p className="text-sm text-muted-foreground px-4 py-6 text-center">No active clients.</p>}
    </div>
  )
}
```

- [ ] **Step 2: (verify in Task 8's tsc run)** — no standalone command; this file is consumed by `AutomationDetailTabs`.

---

## Task 8: Settings tab + verify + commit detail

**Files:**
- Create: `src/components/automations/AutomationSettingsPanel.tsx`

**Interfaces:**
- Consumes: `updateAutomationSettings`.

- [ ] **Step 1: Write `AutomationSettingsPanel.tsx`**

```tsx
'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { updateAutomationSettings } from '@/actions/automations'

type Automation = { id: string; cronExpr: string; digestChannel: string | null; skill: { displayName: string | null; name: string } | null }
const PRESETS = [
  { label: 'Daily 2 AM PHT', expr: '0 18 * * *' },
  { label: 'Every hour', expr: '0 * * * *' },
  { label: 'Weekly Mon', expr: '0 18 * * 1' },
]

export function AutomationSettingsPanel({ automation }: { automation: Automation }) {
  const [cronExpr, setCronExpr] = useState(automation.cronExpr)
  const [digest, setDigest] = useState(automation.digestChannel ?? '')
  const [pending, start] = useTransition()

  const save = () =>
    start(async () => {
      const res = await updateAutomationSettings(automation.id, {
        cronExpr: cronExpr.trim(),
        digestChannel: digest.trim() || null,
      })
      toast[res.ok ? 'success' : 'error'](res.ok ? 'Saved' : (res.error ?? 'Failed'))
    })

  return (
    <div className="space-y-4 max-w-md">
      <div className="space-y-1.5">
        <Label className="text-xs">Runs skill</Label>
        <p className="text-sm text-muted-foreground">{automation.skill?.displayName ?? automation.skill?.name ?? '—'}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cron" className="text-xs">Schedule (cron)</Label>
        <Input id="cron" value={cronExpr} onChange={(e) => setCronExpr(e.target.value)} className="h-8 text-xs font-mono" />
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.expr} type="button" onClick={() => setCronExpr(p.expr)}
              className="text-[11px] px-2 py-0.5 rounded-md border border-border/60 hover:bg-muted/60">{p.label}</button>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="digest" className="text-xs">Digest channel (blank = no digest)</Label>
        <Input id="digest" value={digest} onChange={(e) => setDigest(e.target.value)} placeholder="forum-mentions" className="h-8 text-xs" />
      </div>
      <Button size="sm" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save settings'}</Button>
    </div>
  )
}
```

- [ ] **Step 2: Verify the whole detail area compiles + lints**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 3: Browser verify (both themes)**

On `npm run dev`, open `/automations/forum-mentions`: Results/Clients/Settings tabs switch; enrolling a client with no AI context is disabled with the warning; Settings saves. Check dark + light.

- [ ] **Step 4: Commit Tasks 6-8**

```bash
git add "src/app/(dashboard)/automations/[key]" src/components/automations/AutomationDetailTabs.tsx src/components/automations/MentionInbox.tsx src/components/automations/MentionCard.tsx src/components/automations/AutomationClientsPanel.tsx src/components/automations/AutomationSettingsPanel.tsx
git commit -m "feat(automations): detail page — Results inbox, Clients, Settings"
```

---

## Task 9: Seed the Automation + retire the fan-out ScheduledSkill

**Files:**
- Modify: `scripts/seed-forum-mentions-skill.ts` (local, gitignored — not committed)

**Interfaces:**
- Consumes: Prisma `Automation`, `Skill`, `ScheduledSkill`.

- [ ] **Step 1: Update the seed to create an `Automation` (not a fan-out ScheduledSkill)**

Replace the `ScheduledSkill` fan-out block in `scripts/seed-forum-mentions-skill.ts` with:
```typescript
  const existing = await prisma.automation.findUnique({ where: { key: 'forum-mentions' } })
  if (!existing) {
    const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })
    if (!admin) throw new Error('No ADMIN user to own the automation')
    const cronExpr = '0 18 * * *'
    await prisma.automation.create({
      data: {
        key: 'forum-mentions',
        name: 'Forum Mentions Finder',
        description: 'Finds recommendation threads on Reddit and Facebook groups for enrolled clients.',
        skillId: skill.id,
        cronExpr,
        enabled: false,
        digestChannel: 'forum-mentions',
        input: { serpProvider: 'MCP_SCRAPER' },
        nextRunAt: computeNextRun(cronExpr),
        createdById: admin.id,
      },
    })
    console.log('Created forum-mentions automation (disabled, no clients enrolled).')
  }
  // Clean up the old fan-out ScheduledSkill row if present.
  await prisma.scheduledSkill.deleteMany({ where: { skillId: skill.id } })
```

- [ ] **Step 2: Run it**

Run: `npx tsx scripts/seed-forum-mentions-skill.ts`
Expected: `Created forum-mentions automation (disabled, no clients enrolled).`

- [ ] **Step 3: No commit** (scripts/ is gitignored — the DB row is the deliverable).

---

## Task 10: Sidecar SKILL.md — drop the task step (separate repo)

**Files (claude-sidecar repo, NOT mm-tracker):**
- Modify: `.claude/skills/forum-mentions-finder/SKILL.md`

> Applied on the sidecar repo/VPS. No MagnetOS CI test.

- [ ] **Step 1: Remove Step 7 (create task) from the SKILL.md**

Delete the "If there was at least 1 new hit: search_projects … create_task …" step. Renumber so the final step is "Return a ONE-LINE summary". The skill now only logs mentions via `log_forum_mention`; tasks are created manually from the inbox.

- [ ] **Step 2: Commit (sidecar repo) + redeploy**

```bash
git add .claude/skills/forum-mentions-finder/SKILL.md
git commit -m "feat: forum-mentions logs only; tasks created from the MagnetOS inbox"
```

---

## Task 11: End-to-end verification

- [ ] **Step 1: Full suite**

Run: `npx jest && npx tsc --noEmit && npm run lint`
Expected: all pass.

- [ ] **Step 2: Manual flow (needs the sidecar live)**

Enroll 1-2 clients on `/automations/forum-mentions` → Clients. Enable the automation (Settings/hub toggle) with cron `* * * * *` temporarily. Wait a tick; confirm `ForumMention` rows appear in the Results inbox, Engage/Dismiss move them between filters, "Create task" lands a task, and one Discord digest posts. Restore cron to `0 18 * * *`.

---

## Notes / dependencies

- Reuses: the merged forum-mentions engine (`ForumMention`, `serp_search`/`log_forum_mention` MCP tools, sidecar path, `executeSkill`), `notifyDiscord`, `computeNextRun`/`isValidCronExpr`.
- The `ScheduledSkill.targetScope/postDigest/digestChannel` columns stay dormant (additive-only migration policy).
- Single Railway instance caveat: the automations tick shares the process with the skill tick + workers.
