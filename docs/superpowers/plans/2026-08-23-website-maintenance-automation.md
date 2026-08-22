# Website Monthly Maintenance Automation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a monthly, per-client "Website Monthly Maintenance" Automation that runs public-URL website checks and spins up the month's maintenance board on each enrolled client's project.

**Architecture:** Reuses the existing generic Automation engine unchanged (scheduler → `runClientOnce` → `executeSkill` → `magnetos-runner` sidecar). New work is: 2 read-only MCP tools the sidecar prompt calls, a seed script (Skill + Automation + template-id resolution), a Discord channel key, a `listAutomationRuns` action, and a generic "Runs" panel so the detail page doesn't render the Forum Mentions lead-inbox for this automation. No new Prisma model, no sidecar changes.

**Tech Stack:** Next.js 16 (App Router), Prisma 7 (PostgreSQL), TypeScript strict, `@modelcontextprotocol/sdk` + zod (MCP), Jest (unit tests), `date-fns`, Tailwind v4 / shadcn.

## Global Constraints

- **Path alias:** `@/*` → `src/*`.
- **Public-URL checks only** — never store or use WordPress credentials.
- **Read-only automation** — the sidecar must never modify the live site or post publicly.
- **Commit prefixes:** `feat:` / `feat(scope):` / `fix:` etc. Every commit message ends with the trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **Never push** to any remote as part of this plan; local commits only.
- **MCP tool count** lives in `src/components/admin/api-docs-content.tsx` and `MM-Task-Tracker.md`; new MCP tools must bump those (Task 6 handles docs).
- **Automation `key`:** `website-maintenance`. **Skill `name`:** `website_maintenance`. **Cron:** `0 18 1 * *`. **Discord channel key:** `website-maintenance`. **Template name (verify in DB):** `Website Monthly Hosting & Maintenance`.
- Design reference: `docs/superpowers/specs/2026-08-23-website-maintenance-automation-design.md`.

---

## File Structure

- **Create** `src/lib/client-accounts/lookup.ts` — `getClientAccountForAutomation(clientAccountId)` deterministic resolver. (Task 1)
- **Create** `src/lib/client-accounts/__tests__/lookup.test.ts` — unit tests. (Task 1)
- **Modify** `src/lib/pagespeed/api.ts` — add `runSiteHealthCheck(url, strategy)` returning `SiteHealthResult`. (Task 2)
- **Create** `src/lib/pagespeed/__tests__/site-health-check.test.ts` — unit tests for the no-network branches. (Task 2)
- **Modify** `src/app/api/mcp/route.ts` — register `get_client_account` + `get_site_health` tools + imports. (Tasks 1, 2)
- **Modify** `src/lib/notifications/discord.ts` — add `website-maintenance` channel. (Task 3)
- **Modify** `src/actions/automations.ts` — add `listAutomationRuns`. (Task 4)
- **Create** `src/actions/__tests__/list-automation-runs.test.ts` — unit test. (Task 4)
- **Create** `src/components/automations/AutomationRunsPanel.tsx` — generic run-history panel. (Task 5)
- **Modify** `src/components/automations/AutomationDetailTabs.tsx` — gate first tab by automation key. (Task 5)
- **Modify** `src/app/(dashboard)/automations/[key]/page.tsx` — CRON label + gate hero tiles. (Task 5)
- **Create** `scripts/seed-website-maintenance-skill.ts` — seed Skill + Automation. (Task 6)
- **Modify** `src/components/admin/api-docs-content.tsx` + `MM-Task-Tracker.md` — bump tool count/docs. (Task 6)

---

## Task 1: `get_client_account` MCP tool + resolver

**Files:**
- Create: `src/lib/client-accounts/lookup.ts`
- Test: `src/lib/client-accounts/__tests__/lookup.test.ts`
- Modify: `src/app/api/mcp/route.ts` (add import near line 20-42; register tool near line 1195, before `registerGhlTools(server)`)

**Interfaces:**
- Produces: `getClientAccountForAutomation(clientAccountId: string): Promise<{ clientAccountId: string; businessName: string; website: string | null; projectId: string | null; clientDrive: string | null }>` — returns `website: null` when unset/blank; `projectId: null` when the account has no linked project. Throws `Error("ClientAccount not found")` when the id doesn't resolve.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/client-accounts/__tests__/lookup.test.ts
const findUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { clientAccount: { findUnique: (...a: unknown[]) => findUnique(...a) } },
}))

import { getClientAccountForAutomation } from '../lookup'

beforeEach(() => jest.clearAllMocks())

describe('getClientAccountForAutomation', () => {
  it('throws when the client account does not exist', async () => {
    findUnique.mockResolvedValue(null)
    await expect(getClientAccountForAutomation('nope')).rejects.toThrow('ClientAccount not found')
  })

  it('returns website + projectId + drive on the happy path', async () => {
    findUnique.mockResolvedValue({
      businessName: 'Big Red',
      website: 'https://bigred.com',
      clientDrive: 'https://drive.google.com/x',
      project: { id: 'p1' },
    })
    const r = await getClientAccountForAutomation('c1')
    expect(r).toEqual({
      clientAccountId: 'c1',
      businessName: 'Big Red',
      website: 'https://bigred.com',
      projectId: 'p1',
      clientDrive: 'https://drive.google.com/x',
    })
  })

  it('normalises blank website to null and missing project to null', async () => {
    findUnique.mockResolvedValue({
      businessName: 'No Site Co',
      website: '   ',
      clientDrive: null,
      project: null,
    })
    const r = await getClientAccountForAutomation('c2')
    expect(r.website).toBeNull()
    expect(r.projectId).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/client-accounts/__tests__/lookup.test.ts`
Expected: FAIL — cannot find module `../lookup`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/client-accounts/lookup.ts
import prisma from '@/lib/prisma'

export type ClientAccountForAutomation = {
  clientAccountId: string
  businessName: string
  website: string | null
  projectId: string | null
  clientDrive: string | null
}

// Deterministic clientAccountId → { website, projectId, drive } resolver for
// automation sidecar prompts (e.g. Website Monthly Maintenance). Read-only.
export async function getClientAccountForAutomation(
  clientAccountId: string,
): Promise<ClientAccountForAutomation> {
  const row = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      businessName: true,
      website: true,
      clientDrive: true,
      project: { select: { id: true } },
    },
  })
  if (!row) throw new Error('ClientAccount not found')
  const website = row.website && row.website.trim().length > 0 ? row.website.trim() : null
  return {
    clientAccountId,
    businessName: row.businessName,
    website,
    projectId: row.project?.id ?? null,
    clientDrive: row.clientDrive ?? null,
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/client-accounts/__tests__/lookup.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Register the MCP tool**

In `src/app/api/mcp/route.ts`, add the import alongside the other lib imports (near lines 20–42):

```ts
import { getClientAccountForAutomation } from "@/lib/client-accounts/lookup";
```

Then register the tool immediately before `registerGhlTools(server);` (around line 1197):

```ts
  // ── get_client_account ───────────────────────────────────────────────────────
  server.tool(
    "get_client_account",
    "Resolve a ClientAccount id to its business name, website URL, linked projectId, and Google Drive link. Use at the start of a per-client automation run to get the site URL + project to work on.",
    { clientAccountId: z.string().describe("ClientAccount id (injected by the automation fan-out)") },
    async ({ clientAccountId }) => {
      try {
        return ok(await getClientAccountForAutomation(clientAccountId));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );
```

- [ ] **Step 6: Typecheck + commit**

Run: `npx tsc --noEmit`
Expected: no new errors.

```bash
git add src/lib/client-accounts/lookup.ts src/lib/client-accounts/__tests__/lookup.test.ts "src/app/api/mcp/route.ts"
git commit -m "feat(automations): add get_client_account MCP tool for automation runs"
```

---

## Task 2: `get_site_health` MCP tool + `runSiteHealthCheck`

**Files:**
- Modify: `src/lib/pagespeed/api.ts` (add `runSiteHealthCheck`; `fetchSiteHealth`, `isPageSpeedConfigured`, `PsiStrategy`, `SiteHealthResult` already exist)
- Test: `src/lib/pagespeed/__tests__/site-health-check.test.ts`
- Modify: `src/app/api/mcp/route.ts` (import + register tool)

**Interfaces:**
- Consumes: `fetchSiteHealth(rawUrl: string, strategy?: PsiStrategy): Promise<SiteHealthData>` (throws on network/HTTP error); `isPageSpeedConfigured(): boolean`; `SiteHealthResult` from `./types`.
- Produces: `runSiteHealthCheck(url: string | null | undefined, strategy?: PsiStrategy): Promise<SiteHealthResult>` — never throws for the guard branches; returns `{ configured: false, reason: "no-website" }` for blank url, `{ configured: false, reason: "env-missing" }` when the API key is unset, else `{ configured: true, fetchedAt, ...SiteHealthData }`.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/pagespeed/__tests__/site-health-check.test.ts
import { runSiteHealthCheck } from '../api'

describe('runSiteHealthCheck (no-network branches)', () => {
  const OLD = process.env.PAGESPEED_API_KEY

  afterEach(() => { process.env.PAGESPEED_API_KEY = OLD })

  it('returns no-website for a blank url', async () => {
    const r = await runSiteHealthCheck('   ', 'mobile')
    expect(r).toEqual({ configured: false, reason: 'no-website' })
  })

  it('returns env-missing when PAGESPEED_API_KEY is unset', async () => {
    delete process.env.PAGESPEED_API_KEY
    const r = await runSiteHealthCheck('https://example.com', 'mobile')
    expect(r).toEqual({ configured: false, reason: 'env-missing' })
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/pagespeed/__tests__/site-health-check.test.ts`
Expected: FAIL — `runSiteHealthCheck` is not exported.

- [ ] **Step 3: Write minimal implementation**

Append to `src/lib/pagespeed/api.ts` (it already imports `fetchSiteHealth`'s deps, `PsiStrategy`, and `SiteHealthResult`/`SiteHealthData` from `./types`; add the type import if not present):

```ts
/** MCP-facing wrapper: guards blank-url + unconfigured-key BEFORE any network
 *  call, then delegates to fetchSiteHealth. Never throws for the guard cases so
 *  the sidecar gets a clean "not configured" signal instead of an error frame. */
export async function runSiteHealthCheck(
  url: string | null | undefined,
  strategy: PsiStrategy = "mobile",
): Promise<SiteHealthResult> {
  if (!url || url.trim().length === 0) return { configured: false, reason: "no-website" };
  if (!isPageSpeedConfigured()) return { configured: false, reason: "env-missing" };
  const data = await fetchSiteHealth(url.trim(), strategy);
  return { configured: true, fetchedAt: new Date().toISOString(), ...data };
}
```

(If `SiteHealthResult` is not already imported at the top of `api.ts`, add it to the existing `./types` import.)

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/pagespeed/__tests__/site-health-check.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Register the MCP tool**

In `src/app/api/mcp/route.ts` add the import near the other lib imports:

```ts
import { runSiteHealthCheck } from "@/lib/pagespeed/api";
```

Register immediately after the `get_client_account` tool (before `registerGhlTools`):

```ts
  // ── get_site_health ──────────────────────────────────────────────────────────
  server.tool(
    "get_site_health",
    "Fetch PageSpeed Insights / Core Web Vitals for a URL (Lighthouse performance score, CrUX field data, top opportunities). strategy = mobile | desktop. Returns { configured: false } when the site URL is blank or PAGESPEED_API_KEY is unset.",
    {
      url: z.string().describe("Public site URL to measure"),
      strategy: z.enum(["mobile", "desktop"]).optional().describe("Default 'mobile'"),
    },
    async ({ url, strategy }) => {
      try {
        return ok(await runSiteHealthCheck(url, strategy ?? "mobile"));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );
```

- [ ] **Step 6: Typecheck + commit**

Run: `npx tsc --noEmit`
Expected: no new errors.

```bash
git add "src/lib/pagespeed/api.ts" src/lib/pagespeed/__tests__/site-health-check.test.ts "src/app/api/mcp/route.ts"
git commit -m "feat(automations): add get_site_health MCP tool (PageSpeed wrapper)"
```

---

## Task 3: `website-maintenance` Discord channel

**Files:**
- Modify: `src/lib/notifications/discord.ts:1-35`

**Interfaces:**
- Produces: `DiscordChannelKey` now includes `"website-maintenance"`, mapped to env var `DISCORD_WEBHOOK_WEBSITE_MAINTENANCE`.

- [ ] **Step 1: Add the channel key**

Edit the `DiscordChannelKey` union (lines 1–6) to add the new member:

```ts
export type DiscordChannelKey =
  | "email-tasks"
  | "meeting-notes"
  | "client-requests"
  | "whatsapp-tasks"
  | "forum-mentions"
  | "website-maintenance";
```

- [ ] **Step 2: Add the env mapping**

Edit `ENV_VAR_BY_CHANNEL` (lines 29–35) to add:

```ts
  "website-maintenance": "DISCORD_WEBHOOK_WEBSITE_MAINTENANCE",
```

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: no new errors (the `Record<DiscordChannelKey, string>` map is now exhaustive again).

- [ ] **Step 4: Commit**

```bash
git add "src/lib/notifications/discord.ts"
git commit -m "feat(automations): add website-maintenance Discord channel key"
```

---

## Task 4: `listAutomationRuns` action

**Files:**
- Modify: `src/actions/automations.ts` (append the new action; imports `prisma` + `requireAdminOrManager` already present)
- Test: `src/actions/__tests__/list-automation-runs.test.ts`

**Interfaces:**
- Produces: `listAutomationRuns(automationId: string, opts?: { cursor?: string; limit?: number }): Promise<{ runs: AutomationRunRow[]; hasMore: boolean }>` where `AutomationRunRow = { id: string; status: RunStatus; error: string | null; output: unknown; queuedAt: Date; durationMs: number | null; clientAccount: { id: string; businessName: string; project: { id: string } | null } | null }`. Default `limit` = 20. Keyset pagination: fetches `limit + 1`, `hasMore` true when the extra row is present, ordered `queuedAt desc, id desc`.

- [ ] **Step 1: Write the failing test**

```ts
// src/actions/__tests__/list-automation-runs.test.ts
const findMany = jest.fn()
jest.mock('@/lib/agents/auth', () => ({ requireAdminOrManager: jest.fn() }))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { skillRun: { findMany: (...a: unknown[]) => findMany(...a) } },
}))

import { listAutomationRuns } from '../automations'

beforeEach(() => jest.clearAllMocks())

const row = (id: string) => ({
  id, status: 'SUCCESS', error: null, output: 'ok', queuedAt: new Date(), durationMs: 1000,
  clientAccount: { id: 'c1', businessName: 'Big Red', project: { id: 'p1' } },
})

describe('listAutomationRuns', () => {
  it('requests limit + 1 rows scoped to the automation, newest first', async () => {
    findMany.mockResolvedValue([row('r1'), row('r2')])
    await listAutomationRuns('a1', { limit: 20 })
    const arg = findMany.mock.calls[0][0]
    expect(arg.where).toEqual({ automationId: 'a1' })
    expect(arg.take).toBe(21)
    expect(arg.orderBy).toEqual([{ queuedAt: 'desc' }, { id: 'desc' }])
  })

  it('sets hasMore=true and trims to limit when the extra row is present', async () => {
    findMany.mockResolvedValue([row('r1'), row('r2'), row('r3')])
    const r = await listAutomationRuns('a1', { limit: 2 })
    expect(r.hasMore).toBe(true)
    expect(r.runs.map((x) => x.id)).toEqual(['r1', 'r2'])
  })

  it('applies the cursor with skip:1 when provided', async () => {
    findMany.mockResolvedValue([row('r4')])
    await listAutomationRuns('a1', { limit: 20, cursor: 'r3' })
    const arg = findMany.mock.calls[0][0]
    expect(arg.cursor).toEqual({ id: 'r3' })
    expect(arg.skip).toBe(1)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/actions/__tests__/list-automation-runs.test.ts`
Expected: FAIL — `listAutomationRuns` is not exported.

- [ ] **Step 3: Write minimal implementation**

Append to `src/actions/automations.ts`:

```ts
// Generic run history for an automation's detail page ("Runs" tab). Keyset
// pagination, newest first, joined to the client name + linked project.
export async function listAutomationRuns(
  automationId: string,
  opts?: { cursor?: string; limit?: number },
) {
  await requireAdminOrManager()
  const limit = opts?.limit ?? 20
  const rows = await prisma.skillRun.findMany({
    where: { automationId },
    orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(opts?.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    select: {
      id: true,
      status: true,
      error: true,
      output: true,
      queuedAt: true,
      durationMs: true,
      clientAccount: {
        select: { id: true, businessName: true, project: { select: { id: true } } },
      },
    },
  })
  const hasMore = rows.length > limit
  return { runs: hasMore ? rows.slice(0, limit) : rows, hasMore }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/actions/__tests__/list-automation-runs.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Typecheck + commit**

Run: `npx tsc --noEmit`
Expected: no new errors.

```bash
git add "src/actions/automations.ts" src/actions/__tests__/list-automation-runs.test.ts
git commit -m "feat(automations): add listAutomationRuns for generic run history"
```

---

## Task 5: Generic "Runs" panel + detail-page gating

**Files:**
- Create: `src/components/automations/AutomationRunsPanel.tsx`
- Modify: `src/components/automations/AutomationDetailTabs.tsx`
- Modify: `src/app/(dashboard)/automations/[key]/page.tsx:12-17` (CRON label) + `:38-43` (hero tiles) + `:113` (pass `key`)

**Interfaces:**
- Consumes: `listAutomationRuns(automationId, { cursor?, limit? })` from Task 4.
- The `AutomationDetailTabs` `automation` prop type gains `key: string` (the object already carries it — `getAutomation` returns the full row — only the TS type needs widening).

- [ ] **Step 1: Create the Runs panel**

```tsx
// src/components/automations/AutomationRunsPanel.tsx
'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { History, CheckCircle2, XCircle, Loader2, ExternalLink } from 'lucide-react'
import { listAutomationRuns } from '@/actions/automations'

type Run = Awaited<ReturnType<typeof listAutomationRuns>>['runs'][number]

const STATUS_META: Record<string, { cls: string; label: string }> = {
  SUCCESS: { cls: 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25', label: 'Success' },
  FAILED: { cls: 'bg-rose-500/12 text-rose-500 ring-rose-500/25', label: 'Failed' },
  RUNNING: { cls: 'bg-primary/12 text-primary ring-primary/25', label: 'Running' },
  QUEUED: { cls: 'bg-muted/60 text-muted-foreground ring-border/60', label: 'Queued' },
}

function oneLine(output: unknown): string {
  if (output == null) return ''
  const s = typeof output === 'string' ? output : JSON.stringify(output)
  return s.length > 160 ? `${s.slice(0, 159)}…` : s
}

export function AutomationRunsPanel({ automationId }: { automationId: string }) {
  const [runs, setRuns] = useState<Run[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [pending, start] = useTransition()

  useEffect(() => {
    listAutomationRuns(automationId, { limit: 20 }).then((r) => {
      setRuns(r.runs)
      setHasMore(r.hasMore)
      setLoading(false)
    })
  }, [automationId])

  const loadMore = () => {
    const cursor = runs[runs.length - 1]?.id
    if (!cursor) return
    start(async () => {
      const r = await listAutomationRuns(automationId, { limit: 20, cursor })
      setRuns((prev) => [...prev, ...r.runs])
      setHasMore(r.hasMore)
    })
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading runs…
      </div>
    )
  }

  if (runs.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-16 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted/60 ring-1 ring-inset ring-border/60">
          <History className="h-5 w-5 text-muted-foreground" />
        </div>
        <p className="text-sm font-semibold">No runs yet</p>
        <p className="max-w-xs text-xs text-muted-foreground">
          Enroll clients on the Clients tab and use “Run now”, or wait for the schedule. Results land on each client’s board.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {runs.map((run) => {
        const meta = STATUS_META[run.status] ?? STATUS_META.QUEUED
        const Icon = run.status === 'SUCCESS' ? CheckCircle2 : run.status === 'FAILED' ? XCircle : Loader2
        const projectId = run.clientAccount?.project?.id
        return (
          <div
            key={run.id}
            className="flex items-start gap-3 rounded-xl border border-border/50 bg-background/40 p-3.5"
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${meta.cls.split(' ')[1]}`} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">
                  {run.clientAccount?.businessName ?? 'Unknown client'}
                </span>
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${meta.cls}`}>
                  {meta.label}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatDistanceToNow(new Date(run.queuedAt), { addSuffix: true })}
                </span>
                {projectId && (
                  <Link
                    href={`/projects/${projectId}`}
                    className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  >
                    Board <ExternalLink className="h-3 w-3" />
                  </Link>
                )}
              </div>
              {(run.error || oneLine(run.output)) && (
                <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {run.error ? `Error: ${run.error}` : oneLine(run.output)}
                </p>
              )}
            </div>
          </div>
        )
      })}
      {hasMore && (
        <button
          onClick={loadMore}
          disabled={pending}
          className="mx-auto mt-2 flex items-center gap-2 rounded-full border border-border/60 px-4 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
        >
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          Load more
        </button>
      )}
    </div>
  )
}
```

- [ ] **Step 2: Gate the first tab in `AutomationDetailTabs.tsx`**

Add `key: string` to the `Automation` type (after `id`, around line 10):

```ts
type Automation = {
  id: string
  key: string
  cronExpr: string
```

Add the import (after line 7):

```ts
import { AutomationRunsPanel } from './AutomationRunsPanel'
import { History } from 'lucide-react'
```

Inside the component, derive the mode and make the first tab label/icon dynamic. Replace the static `TABS` usage: compute it from the key.

```ts
  const isMentions = automation.key === 'forum-mentions'
  const firstTab = isMentions
    ? { key: 'Results' as const, label: 'Results', icon: Inbox }
    : { key: 'Results' as const, label: 'Runs', icon: History }
  const tabs = [
    firstTab,
    { key: 'Clients' as const, label: 'Clients', icon: Users },
    { key: 'Settings' as const, label: 'Settings', icon: Settings2 },
  ]
```

Replace the module-level `TABS` references (the `.map` and the `useState` init) with `tabs`, and keep `useState<(typeof tabs)[number]['key']>('Results')`. Update `badgeFor` so the first tab's badge only shows for mentions:

```ts
  const badgeFor = (key: string) =>
    key === 'Results' ? (isMentions ? stats?.newMentions : undefined)
      : key === 'Clients' ? stats?.enrolledClients
      : undefined
```

Finally, swap the body render for the first tab:

```tsx
      {tab === 'Results' && (isMentions
        ? <MentionInbox automationId={automation.id} />
        : <AutomationRunsPanel automationId={automation.id} />)}
      {tab === 'Clients' && <AutomationClientsPanel automationId={automation.id} />}
      {tab === 'Settings' && <AutomationSettingsPanel automation={automation} />}
```

(Delete the now-unused module-level `TABS` const.)

- [ ] **Step 3: CRON label + hero tiles in `page.tsx`**

Add to `CRON_LABELS` (line 12-16):

```ts
  '0 18 1 * *': 'Monthly · 1st, 2 AM PHT',
```

Replace the `tiles` array (lines 38-43) so mention tiles only show for the forum automation:

```ts
  const isMentions = automation.key === 'forum-mentions'
  const tiles = [
    ...(isMentions
      ? [
          { label: 'New mentions', value: stats.newMentions, Icon: Inbox, accent: 'text-primary' },
          { label: 'Engaged', value: stats.engagedMentions, Icon: MessageSquareReply, accent: 'text-emerald-500' },
        ]
      : []),
    { label: 'Enrolled clients', value: stats.enrolledClients, Icon: Users, accent: 'text-sky-500' },
    { label: 'Active clients', value: stats.totalClients, Icon: Building2, accent: 'text-muted-foreground' },
  ]
```

(The grid uses `sm:grid-cols-4`; with 2 tiles it simply renders 2 columns — acceptable. No further change needed.)

`AutomationDetailTabs` already receives the full `automation` (line 113) which now includes `key`; no change to that line.

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: no new errors.

- [ ] **Step 5: Commit**

```bash
git add src/components/automations/AutomationRunsPanel.tsx "src/components/automations/AutomationDetailTabs.tsx" "src/app/(dashboard)/automations/[key]/page.tsx"
git commit -m "feat(automations): generic Runs panel for non-mention automations"
```

---

## Task 6: Seed script + MCP docs bump

**Files:**
- Create: `scripts/seed-website-maintenance-skill.ts`
- Modify: `src/components/admin/api-docs-content.tsx` (tool count badge + grid) and `MM-Task-Tracker.md` (tool list)

**Interfaces:**
- Consumes: `computeNextRun(cronExpr)` from `@/lib/agents/skills/scheduler`; Prisma models `skill`, `automation`, `projectTemplate`, `user`.

- [ ] **Step 1: Write the seed script**

```ts
// scripts/seed-website-maintenance-skill.ts
/**
 * Seed the "Website Monthly Maintenance" skill (CLAUDE_CODE, generic
 * magnetos-runner) + a monthly Automation. Idempotent (upsert on skill name;
 * automation created only if absent). Resolves the maintenance ProjectTemplate
 * id by name and stores it in Automation.input.
 *
 * Usage: npx tsx scripts/seed-website-maintenance-skill.ts
 */
import 'dotenv/config'
import prisma from '@/lib/prisma'
import { computeNextRun } from '@/lib/agents/skills/scheduler'

const TEMPLATE_NAME = 'Website Monthly Hosting & Maintenance'

async function main() {
  const inputSchema = [
    { name: 'clientAccountId', type: 'string', required: true, description: 'ClientAccount id (injected by fan-out)' },
    { name: 'clientName', type: 'string', required: true, description: 'Client business name' },
    { name: 'maintenanceTemplateId', type: 'string', required: false, description: 'Project template id to apply (from Automation.input)' },
  ]

  const promptTemplate = [
    'You are running "Website Monthly Maintenance" for the client "{{clientName}}" (clientAccountId: {{clientAccountId}}).',
    "The client's brand/context is above. Maintenance project template id: {{maintenanceTemplateId}}.",
    '',
    'Available MagnetOS MCP tools: get_client_account, get_site_health, create_subproject, list_tasks, create_task, update_subtask, list_drive_files.',
    'You perform READ-ONLY checks. NEVER modify the live website, log in to it, or post anything publicly.',
    '',
    'Steps:',
    '1. Call get_client_account with clientAccountId "{{clientAccountId}}". Read { website, projectId, businessName, clientDrive }.',
    '2. If website is empty, STOP and return exactly: skipped (no website on file). If projectId is null, STOP and return exactly: skipped (no linked project).',
    '3. Create this month\'s board: create_subproject with { projectId, name: "Website Maintenance — <current Month YYYY>", templateId: "{{maintenanceTemplateId}}" }. Keep the returned subprojectId.',
    '4. Run the public-URL checks, recording pass / needs-attention / fail with specifics for each:',
    '   a. Performance — get_site_health(website, "mobile") and get_site_health(website, "desktop"): note performanceScore + overall Core Web Vitals.',
    '   b. Site live + SSL — fetch the site; confirm HTTP 200 and a valid TLS certificate; note the certificate expiry date.',
    '   c. 404s / redirects — fetch /sitemap.xml (or crawl the main navigation) and check key URLs for 404s or long redirect chains.',
    '   d. Metadata — for the homepage + up to 3 key pages, check for a <title>, a meta description, and exactly one H1.',
    '   e. Alt-text — on those pages, count <img> tags missing a non-empty alt attribute (detection only, do not fix).',
    '   f. Drive review — call list_drive_files for the projectId and summarise any new client submissions.',
    '5. Compose a concise maintenance report grouped by the 5 checklist categories, with an overall PASS / NEEDS ATTENTION / FAIL, a short changelog of what you checked, and recommendations for the manual follow-ups.',
    '6. Write the report into the board: call list_tasks for the new subprojectId to get task + subtask ids, then create_task titled "📋 Monthly Report — <Month YYYY>" with the full report as its description. For each AUTOMATED check that passed, call update_subtask to mark the matching subtask completed.',
    '7. Return a ONE-LINE summary, e.g. "PASS — CWV ok, SSL 62d, 0 404s, 2 imgs missing alt".',
  ].join('\n')

  const skill = await prisma.skill.upsert({
    where: { name: 'website_maintenance' },
    update: { skillType: 'CLAUDE_CODE', claudeCodeSkillName: 'magnetos-runner', promptTemplate, inputSchema },
    create: {
      name: 'website_maintenance',
      displayName: 'Website Monthly Maintenance',
      description:
        'Monthly public-URL website check (PageSpeed/CWV, SSL, 404s, metadata, alt-text, Drive review) that also spins up the month\'s maintenance board on the client\'s project.',
      skillType: 'CLAUDE_CODE',
      claudeCodeSkillName: 'magnetos-runner',
      promptTemplate,
      inputSchema,
      enabled: true,
    },
  })

  const existing = await prisma.automation.findUnique({ where: { key: 'website-maintenance' } })
  if (!existing) {
    const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })
    if (!admin) throw new Error('No ADMIN user to own the automation')

    const template = await prisma.projectTemplate.findFirst({
      where: { name: TEMPLATE_NAME },
      select: { id: true },
    })
    if (!template) {
      throw new Error(
        `ProjectTemplate "${TEMPLATE_NAME}" not found. Create it in the Templates library first, then re-run this seed.`,
      )
    }

    const cronExpr = '0 18 1 * *' // 1st of month, 18:00 UTC = 2 AM PHT
    await prisma.automation.create({
      data: {
        key: 'website-maintenance',
        name: 'Website Monthly Maintenance',
        description:
          'Runs public-URL website checks for enrolled clients and creates the month\'s maintenance board on their project.',
        skillId: skill.id,
        cronExpr,
        enabled: false, // enable after a manual test run passes
        digestChannel: 'website-maintenance',
        input: { maintenanceTemplateId: template.id },
        nextRunAt: computeNextRun(cronExpr),
        createdById: admin.id,
      },
    })
    console.log(`Created website-maintenance automation (disabled). Template id: ${template.id}`)
  } else {
    console.log('Automation already exists — left as-is.')
  }

  console.log('Seeded website_maintenance skill + automation')
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
```

- [ ] **Step 2: Verify the template name against the DB (do not guess)**

Before running the seed, confirm the exact template name string. Run a quick check:

Run: `npx tsx -e "import 'dotenv/config'; import p from './src/lib/prisma'; p.projectTemplate.findMany({ where: { name: { contains: 'Maintenance', mode: 'insensitive' } }, select: { name: true } }).then(r => { console.log(r); process.exit(0) })"`
Expected: prints the real template name. If it differs from `Website Monthly Hosting & Maintenance`, update `TEMPLATE_NAME` in the seed to match exactly.

- [ ] **Step 3: Run the seed**

Run: `npx tsx scripts/seed-website-maintenance-skill.ts`
Expected: logs `Created website-maintenance automation (disabled). Template id: …` then `Seeded website_maintenance skill + automation`. (If it throws "ProjectTemplate … not found", the template name is wrong or the template doesn't exist — fix and re-run.)

- [ ] **Step 4: Bump MCP tool docs**

In `src/components/admin/api-docs-content.tsx`: increase the tool count badge (39 → 41) and add `get_client_account` + `get_site_health` to the visible tools grid. In `MM-Task-Tracker.md`: add the two tools to the MCP tools list and bump the stated count. (Search both files for `39` / the tool grid to locate the exact spots.)

- [ ] **Step 5: Typecheck + commit**

Run: `npx tsc --noEmit`
Expected: no new errors.

```bash
git add scripts/seed-website-maintenance-skill.ts "src/components/admin/api-docs-content.tsx" MM-Task-Tracker.md
git commit -m "feat(automations): seed Website Monthly Maintenance automation + docs"
```

---

## Task 7: Full test run + manual E2E checklist

**Files:** none (verification only).

- [ ] **Step 1: Run the full affected test suite**

Run: `npx jest src/lib/client-accounts src/lib/pagespeed src/actions/__tests__/list-automation-runs.test.ts`
Expected: all green.

- [ ] **Step 2: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no new errors/warnings in the touched files.

- [ ] **Step 3: Manual E2E (documented, run by the user in prod/staging)**

Preconditions: sidecar `magnetos-runner` live with `.mcp.json` → `https://magnetos.io/api/mcp`; `PAGESPEED_API_KEY` + `DISCORD_WEBHOOK_WEBSITE_MAINTENANCE` set; the maintenance template exists; one hosted client has `website` + a linked project.

1. Open `/automations/website-maintenance` → confirm the detail page renders with a **Runs** tab (not a mention inbox) and monthly cron label.
2. Clients tab → enroll one hosted client → click **Run now**.
3. Watch the Runs tab: a run appears, transitions to Success with a one-line summary.
4. Open that client's board → confirm a **"Website Maintenance — <Month YYYY>"** board was created with the 5 categories + 33 subtasks, a **"📋 Monthly Report"** task exists with the report, and passed auto-checks are ticked.
5. Confirm the Discord `website-maintenance` channel received the run summary.
6. Only after this passes: flip the automation **enabled** on (Settings tab) so the monthly schedule fires.

- [ ] **Step 4: Commit any doc fixups** (if the E2E revealed a prompt tweak — prompt edits are made from the Settings tab UI, not code, so usually nothing to commit here).

---

## Self-Review Notes

- **Spec coverage:** scope (auto-checks + kick off runbook) → Task 6 prompt steps 3–6; results-into-task → prompt step 6 + Runs panel (Task 5); public-URL-only → prompt guardrail + no-cred design; template-id via `Automation.input` → Task 6; Discord → Task 3 + seed `digestChannel`; monthly cron seeded disabled → Task 6; new MCP tools → Tasks 1–2; UI wrinkle (mention inbox) → Task 5.
- **No new Prisma model / no sidecar change** — confirmed; all reused plumbing is generic.
- **Type consistency:** `getClientAccountForAutomation` return shape is consumed only by the MCP wrapper (Task 1); `runSiteHealthCheck` returns `SiteHealthResult` (Task 2); `listAutomationRuns` shape drives `AutomationRunsPanel` via `Awaited<ReturnType<...>>` (Tasks 4–5) so they cannot drift.
- **Open verification (flagged, not a placeholder):** exact `ProjectTemplate.name` string — Task 6 Step 2 verifies it against the DB before the seed runs.
