# Forum Mentions Finder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a daily, per-client "Forum Mentions Finder" that runs on the Claude Code sidecar (`claude -p`), as the first instance of a reusable *scheduled per-client skills* capability — all configured from the MagnetOS UI.

**Architecture:** A per-minute MagnetOS scheduler tick expands a `ScheduledSkill` whose `targetScope=ALL_ACTIVE_CLIENTS` into one `SkillRun` per active `ClientAccount` (injecting that client's `aiContext`), runs each on the sidecar via the existing `CLAUDE_CODE` path, then posts one Discord digest from the runs' summaries. The sidecar's only outbound dependency is the MagnetOS MCP endpoint; SERP search, dedup logging, and the Google-Sheet mirror are all MagnetOS MCP tools, so every key and provider choice lives in MagnetOS.

**Tech Stack:** Next.js 16, React 19, Prisma 7 (PostgreSQL), `@modelcontextprotocol/sdk` MCP server, node-cron scheduler, BullMQ, Jest (ts-jest), shadcn/ui, Zod.

## Global Constraints

- Path alias `@/*` → `src/*`. TypeScript strict mode. Prisma client generated in `src/generated/prisma/` (import `@prisma/client` as existing code does).
- **Never auto-post/comment on a client's behalf.** This tool only surfaces threads + creates internal tasks. Do not build any auto-comment capability.
- **Dedup runs before any write** — enforced by a DB unique constraint `@@unique([clientAccountId, threadUrl])`.
- Missing env var = silent no-op (existing pattern for Discord/Drive/Stripe).
- Commit prefixes: `feat:`, `feat(scope):`, `fix:`, `chore:`, `test:`. Include trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. **Never push** without explicit user approval; local commits are fine.
- Cheap checks between tasks: `npx tsc --noEmit`, `npm run lint`, `npx jest <path>`.
- DB is shared dev+prod on a VPS; migrations use the `mm_shadow` shadow DB. Run `npx prisma migrate dev --name <name>`.
- Cap query volume at **2 queries per client** (daily job — noise compounds).
- Single Railway instance only (same caveat as the existing cron scheduler).

---

## File Structure

**Created:**
- `src/lib/serp/types.ts` — normalized SERP result types.
- `src/lib/serp/providers/mcp-scraper.ts` — MCP Scraper adapter.
- `src/lib/serp/index.ts` — `serpSearch()` dispatcher + `getSerpProvider()` setting reader.
- `src/lib/serp/__tests__/mcp-scraper.test.ts`
- `src/lib/forum-mentions/log.ts` — `logForumMention()`, `listForumMentions()`.
- `src/lib/forum-mentions/sheet-mirror.ts` — best-effort n8n Sheet mirror.
- `src/lib/forum-mentions/__tests__/log.test.ts`
- `src/actions/agents/serp-settings.ts` — admin get/set SERP provider.
- `scripts/seed-forum-mentions-skill.ts` — seed the Skill + ScheduledSkill.
- `src/lib/agents/skills/__tests__/fanout.test.ts`
- Sidecar repo (separate): `.mcp.json`, `.claude/skills/magnetos-runner/SKILL.md`, `.claude/skills/forum-mentions-finder/SKILL.md`.

**Modified:**
- `prisma/schema.prisma` — `ForumMention`, `ScheduledScope` enum, `ScheduledSkill` fields + nullable `clientId`, `SystemSettings.defaultSerpProvider`, `ClientAccount.forumMentions`.
- `src/lib/notifications/discord.ts` — add `"forum-mentions"` channel.
- `src/actions/agents/scheduled-skills.ts` — accept `targetScope` / `postDigest` / `digestChannel`, optional `clientId`.
- `src/lib/agents/skills/scheduler.ts` — fan-out branch + digest.
- `src/app/api/mcp/route.ts` — register `serp_search`, `list_forum_mentions`, `log_forum_mention`.
- `src/components/admin/api-docs-content.tsx` — tool count + grid.
- `MM-Task-Tracker.md` — document the 3 tools.
- `src/components/agents/SkillSchedulesPanel.tsx` — targetScope/postDigest/digestChannel controls.
- `src/app/(dashboard)/agents/settings/**` — SERP provider setting UI (exact file located in Task 8).

---

## Task 1: Schema — ForumMention, ScheduledSkill knobs, SERP setting

**Files:**
- Modify: `prisma/schema.prisma`
- Migration: `prisma/migrations/<ts>_forum_mentions/migration.sql` (generated)

**Interfaces:**
- Produces: `ForumMention` model; `ScheduledScope` enum (`SINGLE_CLIENT | ALL_ACTIVE_CLIENTS`); `ScheduledSkill.targetScope/postDigest/digestChannel`, nullable `ScheduledSkill.clientId`; `SystemSettings.defaultSerpProvider String @default("MCP_SCRAPER")`; `ClientAccount.forumMentions ForumMention[]`.

- [ ] **Step 1: Add the `ForumMention` model + enum to `prisma/schema.prisma`**

Add near the other agent/skill models:

```prisma
enum ScheduledScope {
  SINGLE_CLIENT
  ALL_ACTIVE_CLIENTS
}

model ForumMention {
  id              String    @id @default(cuid())
  clientAccountId String
  platform        String    // "REDDIT" | "FACEBOOK_GROUP"
  threadUrl       String
  snippet         String    @db.Text
  service         String?
  city            String?
  query           String?   @db.Text
  foundAt         DateTime  @default(now())
  respondedAt     DateTime?
  taskId          String?
  clientAccount   ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)

  @@unique([clientAccountId, threadUrl])
  @@index([clientAccountId, foundAt])
}
```

- [ ] **Step 2: Add the inverse relation + `ScheduledSkill` fields + `SystemSettings` column**

In `model ClientAccount`, add to the relations block:
```prisma
  forumMentions  ForumMention[]
```

In `model ScheduledSkill`, change `clientId`/`client` to nullable and add fields:
```prisma
  clientId      String?
  client        Client?   @relation(fields: [clientId], references: [id], onDelete: Cascade)
  targetScope   ScheduledScope @default(SINGLE_CLIENT)
  postDigest    Boolean   @default(false)
  digestChannel String?
```

In `model SystemSettings`, add:
```prisma
  defaultSerpProvider String @default("MCP_SCRAPER")
```

- [ ] **Step 3: Create the migration**

Run: `npx prisma migrate dev --name forum_mentions`
Expected: migration created + applied against the shadow DB, `✔ Generated Prisma Client`.

- [ ] **Step 4: Verify types compile**

Run: `npx tsc --noEmit`
Expected: no errors. (`ScheduledSkill.clientId` becoming nullable may surface a type error in `scheduled-skills.ts`/`scheduler.ts` — if so, it is fixed in Tasks 6; for now confirm the schema itself generated. If tsc errors ONLY in those two files due to nullable clientId, proceed; otherwise fix.)

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(forum-mentions): schema — ForumMention, scheduled scope, serp setting"
```

---

## Task 2: SERP provider abstraction + MCP Scraper adapter

**Files:**
- Create: `src/lib/serp/types.ts`, `src/lib/serp/providers/mcp-scraper.ts`, `src/lib/serp/index.ts`
- Test: `src/lib/serp/__tests__/mcp-scraper.test.ts`

**Interfaces:**
- Produces:
  - `interface SerpResult { position: number; title: string; url: string; domain: string; snippet: string }`
  - `parseMcpScraperResponse(json: unknown): SerpResult[]`
  - `serpSearch(query: string, opts?: { provider?: string; gl?: string }): Promise<SerpResult[]>`
  - `getSerpProvider(): Promise<string>` (reads `SystemSettings.defaultSerpProvider`)

- [ ] **Step 1: Write the failing test**

Create `src/lib/serp/__tests__/mcp-scraper.test.ts`:

```typescript
import { parseMcpScraperResponse } from '../providers/mcp-scraper'

describe('parseMcpScraperResponse', () => {
  it('maps organicResults into normalized SerpResult[]', () => {
    const raw = {
      organicResults: [
        { position: 1, title: 'Who do you use for garage door repair?', url: 'https://reddit.com/r/mesa/x', domain: 'reddit.com', snippet: 'Looking for a recommendation...' },
        { position: 2, title: 'Best HVAC', url: 'https://facebook.com/groups/y', domain: 'facebook.com', snippet: 'anyone know a good...' },
      ],
    }
    const out = parseMcpScraperResponse(raw)
    expect(out).toHaveLength(2)
    expect(out[0]).toEqual({
      position: 1,
      title: 'Who do you use for garage door repair?',
      url: 'https://reddit.com/r/mesa/x',
      domain: 'reddit.com',
      snippet: 'Looking for a recommendation...',
    })
  })

  it('returns [] when organicResults is missing or not an array', () => {
    expect(parseMcpScraperResponse({})).toEqual([])
    expect(parseMcpScraperResponse({ organicResults: null })).toEqual([])
    expect(parseMcpScraperResponse('nope')).toEqual([])
  })

  it('drops rows missing a url and defaults missing fields', () => {
    const raw = { organicResults: [{ title: 'x' }, { url: 'https://reddit.com/z', title: 'z' }] }
    const out = parseMcpScraperResponse(raw)
    expect(out).toHaveLength(1)
    expect(out[0].url).toBe('https://reddit.com/z')
    expect(out[0].domain).toBe('reddit.com') // derived from url when absent
    expect(out[0].snippet).toBe('')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/serp/__tests__/mcp-scraper.test.ts`
Expected: FAIL — `Cannot find module '../providers/mcp-scraper'`.

- [ ] **Step 3: Write `src/lib/serp/types.ts`**

```typescript
export interface SerpResult {
  position: number
  title: string
  url: string
  domain: string
  snippet: string
}
```

- [ ] **Step 4: Write `src/lib/serp/providers/mcp-scraper.ts`**

```typescript
import type { SerpResult } from '../types'

function domainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// Parse MCP Scraper's /harvest/sync response into normalized rows.
// Rows without a usable url are dropped; missing fields default safely.
export function parseMcpScraperResponse(json: unknown): SerpResult[] {
  const rows = (json as { organicResults?: unknown })?.organicResults
  if (!Array.isArray(rows)) return []
  const out: SerpResult[] = []
  for (const r of rows) {
    const url = typeof r?.url === 'string' ? r.url : ''
    if (!url) continue
    out.push({
      position: typeof r.position === 'number' ? r.position : 0,
      title: typeof r.title === 'string' ? r.title : '',
      url,
      domain: typeof r.domain === 'string' && r.domain ? r.domain : domainFromUrl(url),
      snippet: typeof r.snippet === 'string' ? r.snippet : '',
    })
  }
  return out
}

// Live call. MCP Scraper auto-retries captchas internally; a `status:captcha`
// body just yields no organicResults, which we treat as "no hits", not an error.
export async function mcpScraperSearch(query: string, gl = 'us'): Promise<SerpResult[]> {
  const key = process.env.MCP_SCRAPER_KEY
  if (!key) throw new Error('MCP_SCRAPER_KEY is not set')
  const res = await fetch('https://mcpscraper.dev/harvest/sync', {
    method: 'POST',
    headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, gl }),
    signal: AbortSignal.timeout(120_000),
  })
  if (!res.ok) throw new Error(`MCP Scraper HTTP ${res.status}`)
  return parseMcpScraperResponse(await res.json())
}
```

- [ ] **Step 5: Write `src/lib/serp/index.ts`**

```typescript
import prisma from '@/lib/prisma'
import type { SerpResult } from './types'
import { mcpScraperSearch } from './providers/mcp-scraper'

export type { SerpResult } from './types'

// Reads the admin-selected SERP provider from the SystemSettings singleton.
export async function getSerpProvider(): Promise<string> {
  const s = await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton' },
    select: { defaultSerpProvider: true },
  })
  return s.defaultSerpProvider
}

// Dispatch a SERP query to the configured (or overridden) provider.
export async function serpSearch(
  query: string,
  opts: { provider?: string; gl?: string } = {},
): Promise<SerpResult[]> {
  const provider = opts.provider ?? (await getSerpProvider())
  switch (provider) {
    case 'MCP_SCRAPER':
      return mcpScraperSearch(query, opts.gl ?? 'us')
    default:
      throw new Error(`Unknown SERP provider: ${provider}`)
  }
}
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `npx jest src/lib/serp/__tests__/mcp-scraper.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add src/lib/serp
git commit -m "feat(forum-mentions): SERP provider abstraction + MCP Scraper adapter"
```

---

## Task 3: Forum-mentions log helper (dedup + Sheet mirror)

**Files:**
- Create: `src/lib/forum-mentions/log.ts`, `src/lib/forum-mentions/sheet-mirror.ts`
- Test: `src/lib/forum-mentions/__tests__/log.test.ts`

**Interfaces:**
- Consumes: `prisma` (`ForumMention`, `ClientAccount`).
- Produces:
  - `listForumMentions(clientAccountId: string): Promise<{ seenUrls: string[]; services: string | null; city: string | null }>`
  - `logForumMention(input: LogInput): Promise<{ isNew: boolean; id: string }>` where `LogInput = { clientAccountId: string; platform: 'REDDIT' | 'FACEBOOK_GROUP'; threadUrl: string; snippet: string; service?: string; city?: string; query?: string }`
  - `mirrorToSheet(clientAccountId: string, row: LogInput): Promise<void>` (best-effort, never throws)

- [ ] **Step 1: Write the failing test**

Create `src/lib/forum-mentions/__tests__/log.test.ts`:

```typescript
import { logForumMention } from '../log'

const upsertClient = jest.fn()
const create = jest.fn()
const findMany = jest.fn()
const findUnique = jest.fn()

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    forumMention: {
      create: (...a: unknown[]) => create(...a),
      findMany: (...a: unknown[]) => findMany(...a),
    },
    clientAccount: { findUnique: (...a: unknown[]) => findUnique(...a) },
  },
}))

jest.mock('../sheet-mirror', () => ({ mirrorToSheet: jest.fn().mockResolvedValue(undefined) }))

beforeEach(() => jest.clearAllMocks())

describe('logForumMention', () => {
  const base = {
    clientAccountId: 'c1',
    platform: 'REDDIT' as const,
    threadUrl: 'https://reddit.com/r/x/1',
    snippet: 'looking for a recommendation',
  }

  it('returns isNew=true when the row inserts', async () => {
    create.mockResolvedValue({ id: 'm1' })
    const out = await logForumMention(base)
    expect(out).toEqual({ isNew: true, id: 'm1' })
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('returns isNew=false when the unique constraint rejects a duplicate', async () => {
    create.mockRejectedValue({ code: 'P2002' })
    const out = await logForumMention(base)
    expect(out.isNew).toBe(false)
  })

  it('does not mirror to the sheet for a duplicate', async () => {
    const { mirrorToSheet } = jest.requireMock('../sheet-mirror')
    create.mockRejectedValue({ code: 'P2002' })
    await logForumMention(base)
    expect(mirrorToSheet).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/forum-mentions/__tests__/log.test.ts`
Expected: FAIL — `Cannot find module '../log'`.

- [ ] **Step 3: Write `src/lib/forum-mentions/sheet-mirror.ts`**

```typescript
import type { LogInput } from './log'

// Best-effort mirror of a new mention into the client's "Forum Mentions"
// Google Sheet tab via the existing n8n webhooks. NEVER throws — the DB row is
// the source of truth; the sheet is a human-facing convenience. Silent no-op
// when N8N_SHEETS_WEBHOOK_BASE is unset.
export async function mirrorToSheet(clientAccountId: string, row: LogInput): Promise<void> {
  const base = process.env.N8N_SHEETS_WEBHOOK_BASE
  if (!base) return
  try {
    await fetch(`${base.replace(/\/$/, '')}/webhook/sheet-values-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientAccountId,
        tab: 'Forum Mentions',
        row: [
          new Date().toISOString().slice(0, 10),
          row.platform === 'REDDIT' ? 'Reddit' : 'Facebook Group',
          row.threadUrl,
          row.snippet,
          row.service ?? '',
          row.city ?? '',
          'FALSE',
          'FALSE',
          row.query ?? '',
        ],
      }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (err) {
    console.error('[forum-mentions] sheet mirror failed:', err)
  }
}
```

- [ ] **Step 4: Write `src/lib/forum-mentions/log.ts`**

```typescript
import prisma from '@/lib/prisma'
import { mirrorToSheet } from './sheet-mirror'

export interface LogInput {
  clientAccountId: string
  platform: 'REDDIT' | 'FACEBOOK_GROUP'
  threadUrl: string
  snippet: string
  service?: string
  city?: string
  query?: string
}

// Already-seen thread URLs (for dedup) + a services/city hint parsed from the
// hub row so the sidecar can build queries without re-reading aiContext.
export async function listForumMentions(clientAccountId: string): Promise<{
  seenUrls: string[]
  services: string | null
  city: string | null
}> {
  const [rows, client] = await Promise.all([
    prisma.forumMention.findMany({
      where: { clientAccountId },
      select: { threadUrl: true },
    }),
    prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: { services: true, serviceArea: true, address: true },
    }),
  ])
  return {
    seenUrls: rows.map((r) => r.threadUrl),
    services: client?.services ?? null,
    city: client?.serviceArea ?? client?.address ?? null,
  }
}

// Insert a mention. The unique constraint (clientAccountId, threadUrl) is the
// dedup guarantee: a duplicate insert throws P2002, which we swallow and report
// as isNew=false. Only genuinely-new rows are mirrored to the sheet.
export async function logForumMention(input: LogInput): Promise<{ isNew: boolean; id: string }> {
  try {
    const row = await prisma.forumMention.create({
      data: {
        clientAccountId: input.clientAccountId,
        platform: input.platform,
        threadUrl: input.threadUrl,
        snippet: input.snippet,
        service: input.service ?? null,
        city: input.city ?? null,
        query: input.query ?? null,
      },
      select: { id: true },
    })
    await mirrorToSheet(input.clientAccountId, input)
    return { isNew: true, id: row.id }
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') {
      return { isNew: false, id: '' }
    }
    throw e
  }
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx jest src/lib/forum-mentions/__tests__/log.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/lib/forum-mentions
git commit -m "feat(forum-mentions): dedup log helper + best-effort sheet mirror"
```

---

## Task 4: Register the 3 MCP tools

**Files:**
- Modify: `src/app/api/mcp/route.ts`
- Modify: `src/components/admin/api-docs-content.tsx` (count 39 → 42, add grid entries)
- Modify: `MM-Task-Tracker.md` (document the 3 tools)

**Interfaces:**
- Consumes: `serpSearch` (Task 2), `logForumMention`/`listForumMentions` (Task 3).
- Produces: MCP tools `serp_search`, `list_forum_mentions`, `log_forum_mention`.

- [ ] **Step 1: Add imports at the top of `src/app/api/mcp/route.ts`**

```typescript
import { serpSearch } from "@/lib/serp";
import { logForumMention, listForumMentions } from "@/lib/forum-mentions/log";
```

- [ ] **Step 2: Register the tools inside `buildServer()` (after the last existing `server.tool(...)`, before `registerGhlTools(server)`)**

```typescript
  // ── serp_search ────────────────────────────────────────────────────────────
  server.tool(
    "serp_search",
    "Run a Google SERP query via the configured provider (default MCP Scraper). Returns organic results (position, title, url, domain, snippet). Use for site:reddit.com / site:facebook.com/groups recommendation-ask scans.",
    {
      query: z.string().describe("Full SERP query string"),
      provider: z.string().optional().describe("Override provider key (default = admin setting)"),
      gl: z.string().optional().describe("Geo country code, default 'us'"),
    },
    async ({ query, provider, gl }) => {
      try {
        const results = await serpSearch(query, { provider, gl });
        return ok(results);
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── list_forum_mentions ─────────────────────────────────────────────────────
  server.tool(
    "list_forum_mentions",
    "Return already-seen forum thread URLs for a client (for dedup) plus a services/city hint. Call this BEFORE logging anything.",
    { clientAccountId: z.string().describe("ClientAccount id") },
    async ({ clientAccountId }) => {
      try {
        return ok(await listForumMentions(clientAccountId));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── log_forum_mention ───────────────────────────────────────────────────────
  server.tool(
    "log_forum_mention",
    "Persist ONE new forum recommendation-ask thread for a client (dedup by unique constraint; returns isNew) and mirror it to the client's Forum Mentions sheet. Never log a URL already returned by list_forum_mentions.",
    {
      clientAccountId: z.string(),
      platform: z.enum(["REDDIT", "FACEBOOK_GROUP"]),
      threadUrl: z.string(),
      snippet: z.string(),
      service: z.string().optional(),
      city: z.string().optional(),
      query: z.string().optional(),
    },
    async (args) => {
      try {
        return ok(await logForumMention(args));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );
```

- [ ] **Step 3: Bump the tool count + add grid rows in `src/components/admin/api-docs-content.tsx`**

Find the tool-count badge (currently `39`) and change it to `42`. Add three grid entries mirroring the existing shape (name + one-line description) for `serp_search`, `list_forum_mentions`, `log_forum_mention`.

- [ ] **Step 4: Document the 3 tools in `MM-Task-Tracker.md`**

Add a "Forum Mentions" subsection under the MCP tools list describing the three tools + their params (mirror the wording from Step 2).

- [ ] **Step 5: Verify compile + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/app/api/mcp/route.ts src/components/admin/api-docs-content.tsx MM-Task-Tracker.md
git commit -m "feat(forum-mentions): serp_search + list/log_forum_mention MCP tools"
```

---

## Task 5: Discord `forum-mentions` channel

**Files:**
- Modify: `src/lib/notifications/discord.ts`

**Interfaces:**
- Produces: `DiscordChannelKey` gains `"forum-mentions"`; env `DISCORD_WEBHOOK_FORUM_MENTIONS`.

- [ ] **Step 1: Add the channel key + env mapping**

In `src/lib/notifications/discord.ts`, extend the union and the map:

```typescript
export type DiscordChannelKey =
  | "email-tasks"
  | "meeting-notes"
  | "client-requests"
  | "whatsapp-tasks"
  | "forum-mentions";
```

```typescript
const ENV_VAR_BY_CHANNEL: Record<DiscordChannelKey, string> = {
  "email-tasks": "DISCORD_WEBHOOK_EMAIL_TASKS",
  "meeting-notes": "DISCORD_WEBHOOK_MEETING_NOTES",
  "client-requests": "DISCORD_WEBHOOK_CLIENT_REQUESTS",
  "whatsapp-tasks": "DISCORD_WEBHOOK_WHATSAPP_TASKS",
  "forum-mentions": "DISCORD_WEBHOOK_FORUM_MENTIONS",
};
```

- [ ] **Step 2: Verify compile**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/notifications/discord.ts
git commit -m "feat(forum-mentions): add forum-mentions Discord channel"
```

---

## Task 6: Scheduler fan-out + digest

**Files:**
- Modify: `src/lib/agents/skills/scheduler.ts`
- Modify: `src/actions/agents/scheduled-skills.ts`
- Test: `src/lib/agents/skills/__tests__/fanout.test.ts`

**Interfaces:**
- Consumes: `executeSkill` (executor), `notifyDiscord` (Task 5), `computeNextRun`.
- Produces: `runFanOutSchedule(sched, now): Promise<{ ran: number; failed: number }>`; `tickScheduledSkills` handles `targetScope=ALL_ACTIVE_CLIENTS`; `createScheduledSkill` accepts `targetScope`/`postDigest`/`digestChannel` + optional `clientId`.

- [ ] **Step 1: Write the failing test**

Create `src/lib/agents/skills/__tests__/fanout.test.ts`:

```typescript
const findManyClients = jest.fn()
const createRun = jest.fn()
const updateSched = jest.fn()
const findManyRuns = jest.fn()
const notifyDiscord = jest.fn()
const executeSkill = jest.fn()

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    clientAccount: { findMany: (...a: unknown[]) => findManyClients(...a) },
    skillRun: {
      create: (...a: unknown[]) => createRun(...a),
      findMany: (...a: unknown[]) => findManyRuns(...a),
    },
    scheduledSkill: { update: (...a: unknown[]) => updateSched(...a) },
  },
}))
jest.mock('../executor', () => ({ executeSkill: (...a: unknown[]) => executeSkill(...a) }))
jest.mock('@/lib/notifications/discord', () => ({ notifyDiscord: (...a: unknown[]) => notifyDiscord(...a) }))

import { runFanOutSchedule } from '../scheduler'

beforeEach(() => jest.clearAllMocks())

const sched = {
  id: 's1',
  cronExpr: '0 9 * * *',
  skillId: 'sk1',
  postDigest: true,
  digestChannel: 'forum-mentions',
  input: { serpProvider: 'MCP_SCRAPER' },
  skill: { id: 'sk1', name: 'forum_mentions_finder' },
}

it('fans out one run per active client with non-empty aiContext', async () => {
  findManyClients.mockResolvedValue([
    { id: 'c1', businessName: 'A' },
    { id: 'c2', businessName: 'B' },
  ])
  createRun.mockImplementation(({ data }: { data: { clientAccountId: string } }) =>
    Promise.resolve({ id: `run-${data.clientAccountId}` }),
  )
  executeSkill.mockResolvedValue({ success: true, result: '1 new thread' })
  findManyRuns.mockResolvedValue([])

  const out = await runFanOutSchedule(sched as never, new Date('2026-07-31T02:00:00Z'))

  expect(createRun).toHaveBeenCalledTimes(2)
  expect(createRun.mock.calls[0][0].data.clientAccountId).toBe('c1')
  expect(createRun.mock.calls[0][0].data.clientId).toBeUndefined()
  expect(out.ran).toBe(2)
})

it('claims the schedule (advances nextRunAt) before running the batch', async () => {
  findManyClients.mockResolvedValue([{ id: 'c1', businessName: 'A' }])
  createRun.mockResolvedValue({ id: 'r1' })
  executeSkill.mockResolvedValue({ success: true, result: 'ok' })

  await runFanOutSchedule(sched as never, new Date('2026-07-31T02:00:00Z'))

  // First scheduledSkill.update call advances nextRunAt (the claim), before any run.
  expect(updateSched.mock.calls[0][0].data.nextRunAt).toBeInstanceOf(Date)
  const claimOrder = updateSched.mock.invocationCallOrder[0]
  const firstRunOrder = executeSkill.mock.invocationCallOrder[0]
  expect(claimOrder).toBeLessThan(firstRunOrder)
})

it('posts exactly one digest when postDigest is true', async () => {
  findManyClients.mockResolvedValue([{ id: 'c1', businessName: 'A' }])
  createRun.mockResolvedValue({ id: 'r1' })
  executeSkill.mockResolvedValue({ success: true, result: '2 new threads' })

  await runFanOutSchedule(sched as never, new Date())

  expect(notifyDiscord).toHaveBeenCalledTimes(1)
  expect(notifyDiscord.mock.calls[0][0]).toBe('forum-mentions')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/agents/skills/__tests__/fanout.test.ts`
Expected: FAIL — `runFanOutSchedule` is not exported.

- [ ] **Step 3: Implement `runFanOutSchedule` + branch in `src/lib/agents/skills/scheduler.ts`**

Add these imports at the top:
```typescript
import { notifyDiscord, type DiscordChannelKey } from '@/lib/notifications/discord'
import type { Prisma } from '@prisma/client'
```

Add the fan-out function (concurrency chunk size 3):
```typescript
const FANOUT_CONCURRENCY = 3

type DueSchedule = Prisma.ScheduledSkillGetPayload<{
  include: { skill: { select: { id: true; name: true } } }
}>

// Expand an ALL_ACTIVE_CLIENTS schedule into one SkillRun per active client
// (with non-empty aiContext), run them with bounded concurrency, then post one
// digest from the runs' summaries. Claims the row (advances nextRunAt) BEFORE
// the batch so the next per-minute tick cannot double-fire a long batch.
export async function runFanOutSchedule(
  sched: DueSchedule,
  now: Date,
): Promise<{ ran: number; failed: number }> {
  // Claim first.
  await prisma.scheduledSkill.update({
    where: { id: sched.id },
    data: { nextRunAt: computeNextRun(sched.cronExpr, now), lastRunAt: now },
  })

  const clients = await prisma.clientAccount.findMany({
    where: {
      status: 'ACTIVE',
      aiContext: { not: null },
      NOT: { aiContext: '' },
    },
    select: { id: true, businessName: true },
  })

  const baseInput = (sched.input ?? {}) as Record<string, unknown>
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
              skillId: sched.skillId,
              skillName: sched.skill.name,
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

  await prisma.scheduledSkill.update({
    where: { id: sched.id },
    data: { lastRunOk: failed === 0, lastRunError: failed === 0 ? null : `${failed} client run(s) failed` },
  })

  if (sched.postDigest && sched.digestChannel) {
    const body =
      summaries.length === 0
        ? `Forum scan ran — no active clients with context today.`
        : `Daily forum scan — ${ran} client run(s), ${failed} failed.\n\n${summaries.join('\n')}`
    await notifyDiscord(sched.digestChannel as DiscordChannelKey, { content: body.slice(0, 1900) })
  }

  return { ran, failed }
}
```

In `tickScheduledSkills`, replace the body of the `for (const sched of due)` loop's start with a branch. Change the `include` to also select what fan-out needs, and dispatch:
```typescript
  const due = await prisma.scheduledSkill.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    take: 50,
    include: { skill: { select: { id: true, name: true } } },
  })

  let ran = 0
  let failed = 0

  for (const sched of due) {
    if (sched.targetScope === 'ALL_ACTIVE_CLIENTS') {
      try {
        const out = await runFanOutSchedule(sched, now)
        ran += out.ran
        failed += out.failed
      } catch (err) {
        console.error(`[scheduler] fan-out failed for ${sched.id}:`, err)
        failed += 1
      }
      continue
    }
    // ── existing SINGLE_CLIENT path unchanged below ──
    try {
      const run = await prisma.skillRun.create({
        data: {
          clientId: sched.clientId,
          skillId: sched.skillId,
          skillName: sched.skill.name,
          input: (sched.input ?? {}) as import('@prisma/client').Prisma.InputJsonValue,
          status: 'QUEUED',
        },
      })
      // ... (keep the rest of the existing single-client body verbatim)
```

Note: `clientId: sched.clientId` is now `string | null` — the create accepts null since `SkillRun.clientId` is already nullable.

- [ ] **Step 4: Extend `createScheduledSkill` in `src/actions/agents/scheduled-skills.ts`**

Change the Zod schema + create call:
```typescript
const createSchema = z.object({
  name: z.string().min(1).max(120),
  skillId: z.string().min(1),
  clientId: z.string().min(1).optional(),
  targetScope: z.enum(['SINGLE_CLIENT', 'ALL_ACTIVE_CLIENTS']).default('SINGLE_CLIENT'),
  postDigest: z.boolean().default(false),
  digestChannel: z.string().optional(),
  cronExpr: z.string().min(1).max(120),
  input: z.record(z.string(), z.unknown()).optional(),
})
```
Add a guard after parse:
```typescript
  if (parsed.targetScope === 'SINGLE_CLIENT' && !parsed.clientId) {
    return { error: 'A client is required for single-client schedules.' }
  }
```
In the `prisma.scheduledSkill.create({ data: {...} })`, add:
```typescript
      clientId: parsed.targetScope === 'ALL_ACTIVE_CLIENTS' ? null : parsed.clientId!,
      targetScope: parsed.targetScope,
      postDigest: parsed.postDigest,
      digestChannel: parsed.digestChannel ?? null,
```
Update `listScheduledSkills`' `client` include to `client: { select: { id: true, name: true } }` stays; the UI must tolerate a null client (Task 7).

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx jest src/lib/agents/skills/__tests__/fanout.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Verify full compile + existing scheduler tests**

Run: `npx tsc --noEmit && npx jest src/lib/agents/skills`
Expected: no type errors; existing scheduler tests still pass.

- [ ] **Step 7: Commit**

```bash
git add src/lib/agents/skills/scheduler.ts src/actions/agents/scheduled-skills.ts src/lib/agents/skills/__tests__/fanout.test.ts
git commit -m "feat(forum-mentions): scheduler fan-out over active clients + digest"
```

---

## Task 7: SkillSchedulesPanel — scope, digest controls

**Files:**
- Modify: `src/components/agents/SkillSchedulesPanel.tsx`

**Interfaces:**
- Consumes: `createScheduledSkill` (Task 6) with new fields.

- [ ] **Step 1: Add state + a scope select + digest controls**

In `SkillSchedulesPanel`, add state:
```typescript
  const [targetScope, setTargetScope] = useState<'SINGLE_CLIENT' | 'ALL_ACTIVE_CLIENTS'>('SINGLE_CLIENT')
  const [postDigest, setPostDigest] = useState(false)
```
Update `handleAdd` to pass the new fields and relax the client requirement:
```typescript
    if (targetScope === 'SINGLE_CLIENT' && !clientId) return toast.error('Client required (cost attribution)')
    ...
      const res = await createScheduledSkill({
        name: name.trim(),
        skillId,
        clientId: targetScope === 'SINGLE_CLIENT' ? clientId : undefined,
        targetScope,
        postDigest,
        digestChannel: postDigest ? 'forum-mentions' : undefined,
        cronExpr: cronExpr.trim(),
        input: savedSampleInput,
      })
```
Add a scope `<select>` above the client select (reuse the existing `<select>` styling), and hide the client select when `targetScope === 'ALL_ACTIVE_CLIENTS'`. Add a `<Switch>` bound to `postDigest` labeled "Post daily Discord digest".

- [ ] **Step 2: Make the `ScheduleRow.client` tolerate null**

Change the interface + render:
```typescript
  client: { id: string; name: string } | null
```
Render the client badge only `s.client && (<Badge ...>{s.client.name}</Badge>)`, and show a `<Badge>All active clients</Badge>` when it's null.

- [ ] **Step 3: Verify compile + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 4: Browser verify (both themes)**

Start `npm run dev`, open a skill edit page's Schedules panel. Confirm: switching scope to "All active clients" hides the client picker; the digest switch renders; creating a schedule succeeds and the row shows the "All active clients" badge. Check dark + light.

- [ ] **Step 5: Commit**

```bash
git add src/components/agents/SkillSchedulesPanel.tsx
git commit -m "feat(forum-mentions): schedule scope + digest controls in SkillSchedulesPanel"
```

---

## Task 8: SERP provider admin setting

**Files:**
- Create: `src/actions/agents/serp-settings.ts`
- Modify: the AI Settings page under `src/app/(dashboard)/agents/settings/` (locate the Image-Generation / System-Default section component and add a SERP card beside it)

**Interfaces:**
- Consumes: `getSerpProvider` (Task 2).
- Produces: `getSerpProviderSetting()` / `setSerpProviderSetting(provider)` server actions.

- [ ] **Step 1: Write the server actions**

Create `src/actions/agents/serp-settings.ts`:
```typescript
'use server'

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

const PROVIDERS = ['MCP_SCRAPER'] as const

export async function getSerpProviderSetting(): Promise<string> {
  await requireAdminOrManager()
  const s = await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton' },
    select: { defaultSerpProvider: true },
  })
  return s.defaultSerpProvider
}

export async function setSerpProviderSetting(provider: string): Promise<{ ok: boolean; error?: string }> {
  await requireAdminOrManager()
  if (!PROVIDERS.includes(provider as (typeof PROVIDERS)[number])) {
    return { ok: false, error: `Unknown provider: ${provider}` }
  }
  await prisma.systemSettings.update({ where: { id: 'singleton' }, data: { defaultSerpProvider: provider } })
  revalidatePath('/agents/settings')
  return { ok: true }
}
```

- [ ] **Step 2: Locate the settings page section**

Run: `grep -rn "Image Generation\|System Default" src/app/(dashboard)/agents/settings src/components/agents | head`
Use the result to find the client component that renders the settings cards; add a small "SERP Provider" card there with a `<select>` (only `MCP_SCRAPER` for now) wired to the two actions, following the existing card + toast pattern.

- [ ] **Step 3: Verify compile + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 4: Browser verify (both themes)**

Open `/agents/settings`; confirm the SERP Provider card renders and saving shows a success toast. Check dark + light.

- [ ] **Step 5: Commit**

```bash
git add src/actions/agents/serp-settings.ts src/app/(dashboard)/agents/settings src/components/agents
git commit -m "feat(forum-mentions): admin SERP provider setting"
```

---

## Task 9: Seed the forum-mentions Skill + schedule

**Files:**
- Create: `scripts/seed-forum-mentions-skill.ts`

**Interfaces:**
- Consumes: Prisma `Skill`, `ScheduledSkill`.

- [ ] **Step 1: Write the seed script**

```typescript
/**
 * Seed the Forum Mentions Finder skill (CLAUDE_CODE, dedicated sidecar skill)
 * and an ALL_ACTIVE_CLIENTS daily schedule. Idempotent (upsert on name).
 *
 * Usage: npx tsx scripts/seed-forum-mentions-skill.ts
 */
import 'dotenv/config'
import prisma from '@/lib/prisma'
import { computeNextRun } from '@/lib/agents/skills/scheduler'

async function main() {
  const inputSchema = [
    { name: 'clientAccountId', type: 'string', required: true, description: 'ClientAccount id (injected by fan-out)' },
    { name: 'clientName', type: 'string', required: true, description: 'Client business name' },
    { name: 'serpProvider', type: 'string', required: false, description: 'SERP provider override' },
  ]
  const promptTemplate =
    'Run the forum-mentions-finder skill for the client "{{clientName}}" (clientAccountId {{clientAccountId}}). ' +
    'Use the injected client context above for services + primary city. ' +
    'Return a one-line summary of new recommendation threads found (or "no new threads", or "skipped (no services on file)").'

  const skill = await prisma.skill.upsert({
    where: { name: 'forum_mentions_finder' },
    update: { skillType: 'CLAUDE_CODE', claudeCodeSkillName: 'forum-mentions-finder', promptTemplate, inputSchema },
    create: {
      name: 'forum_mentions_finder',
      displayName: 'Forum Mentions Finder',
      description: 'Daily Reddit + public Facebook Group scan for recommendation-ask threads matching a client’s services. Logs new hits, creates a task, mirrors to the SEO sheet.',
      skillType: 'CLAUDE_CODE',
      claudeCodeSkillName: 'forum-mentions-finder',
      promptTemplate,
      inputSchema,
      enabled: true,
    },
  })

  // Create the daily fan-out schedule if none exists for this skill.
  const existing = await prisma.scheduledSkill.findFirst({
    where: { skillId: skill.id, targetScope: 'ALL_ACTIVE_CLIENTS' },
  })
  if (!existing) {
    const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })
    if (!admin) throw new Error('No ADMIN user to own the schedule')
    const cronExpr = '0 18 * * *' // 18:00 UTC = 2 AM PHT, matches the CRM nightly cron
    await prisma.scheduledSkill.create({
      data: {
        name: 'Forum Mentions — daily (all active clients)',
        skillId: skill.id,
        targetScope: 'ALL_ACTIVE_CLIENTS',
        postDigest: true,
        digestChannel: 'forum-mentions',
        cronExpr,
        input: { serpProvider: 'MCP_SCRAPER' },
        nextRunAt: computeNextRun(cronExpr),
        createdById: admin.id,
      },
    })
  }
  console.log('Seeded forum-mentions-finder skill + daily schedule')
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
```

- [ ] **Step 2: Run it**

Run: `npx tsx scripts/seed-forum-mentions-skill.ts`
Expected: `Seeded forum-mentions-finder skill + daily schedule`.

- [ ] **Step 3: Commit**

```bash
git add scripts/seed-forum-mentions-skill.ts
git commit -m "feat(forum-mentions): seed skill + daily all-clients schedule"
```

---

## Task 10: Sidecar skill folders + MCP config (separate repo)

**Files (in the `claude-sidecar` repo, NOT mm-tracker):**
- Create: `.mcp.json`
- Create: `.claude/skills/magnetos-runner/SKILL.md`
- Create: `.claude/skills/forum-mentions-finder/SKILL.md`

> This task is applied on the sidecar repo/VPS. It has no MagnetOS CI test — it is verified by the manual E2E in Task 11.

- [ ] **Step 1: Add `.mcp.json` (MagnetOS MCP as the only server)**

```json
{
  "mcpServers": {
    "magnetos": {
      "type": "http",
      "url": "https://<APP_URL>/api/mcp?api_key=<AGENT_ACCESS_KEY>"
    }
  }
}
```
Replace `<APP_URL>` with the MagnetOS origin and `<AGENT_ACCESS_KEY>` with a valid `AgentAccessKey`. Confirm the sidecar's `claude -p` invocation is allowed to use MCP tools (no `--disallowed-tools` blocking `mcp__magnetos__*`).

- [ ] **Step 2: Write `.claude/skills/magnetos-runner/SKILL.md`**

```markdown
---
name: magnetos-runner
description: Generic executor for MagnetOS scheduled prompt-driven skills. Follow the user prompt exactly using the magnetos MCP tools.
---

# magnetos-runner

You are running headlessly for MagnetOS. The user prompt contains the full task and any injected client context. Use the `magnetos` MCP tools as needed (search_projects, create_task, serp_search, list_forum_mentions, log_forum_mention, etc.). Never post publicly or act outside the prompt. Return a short plain-text summary as your final message — it becomes the run's stored output.
```

- [ ] **Step 3: Write `.claude/skills/forum-mentions-finder/SKILL.md`**

```markdown
---
name: forum-mentions-finder
description: Daily per-client scan of Reddit + public Facebook Groups for recommendation-ask threads matching the client's services. Logs new hits, creates a MagnetOS task, returns a one-line summary.
---

# forum-mentions-finder

You run once per client. The client's context (services, primary city, brand) is injected above the task prompt.

## Steps
1. From the injected context, pick the 1-3 highest-value services + the primary city (+ up to 2 secondary cities). If no services/location are present, STOP and return exactly: `skipped (no services on file)`.
2. Call `list_forum_mentions(clientAccountId)` to get already-seen thread URLs. You must never re-log or re-alert a URL in that list.
3. Build up to 2 queries (cap at 2):
   - `site:reddit.com "[city]" [service] (recommend OR "looking for" OR "who do you use" OR "anyone know a good")`
   - `site:facebook.com/groups [service] "[city]" (recommend OR "looking for")`
   Use the client's real service language, not generic category names.
4. Call `serp_search(query)` for each. Read the organic results.
5. Keep a result ONLY if the title/snippet reads like a genuine recommendation-ask ("recommend", "looking for", "anyone know", "who do you use", "need a", "suggestions for", a question near the service term). Discard business listings, review-aggregators, anything not on reddit.com or facebook.com/groups/, and tangential mentions. Drop anything already in the seen list.
6. For each NEW hit, call `log_forum_mention({ clientAccountId, platform, threadUrl, snippet, service, city, query })`. `platform` is `REDDIT` or `FACEBOOK_GROUP`. Skip any where `isNew` comes back false.
7. If there was at least 1 new hit: `search_projects(clientName)` → find the project → `create_task` in its first board (prefer a board named "SEO" or "Tasks") titled `"[clientName] — N new forum recommendation thread(s) to comment on"`, description = markdown list of the new hits + "comment as the business only if it's a genuine fit." Priority MEDIUM. If no project matches, skip the task.
8. Return a ONE-LINE summary: e.g. `2 new: Reddit (garage door, Mesa), FB (…)` or `no new threads`.

## Never
- Never auto-comment or post on the client's behalf. Surface + task only.
```

- [ ] **Step 4: Deploy the sidecar + set env**

On the VPS: pull the sidecar repo, ensure `.mcp.json` env substituted, redeploy the container. Confirm `MCP_SCRAPER_KEY`, `DISCORD_WEBHOOK_FORUM_MENTIONS`, `N8N_SHEETS_WEBHOOK_BASE` are set **on MagnetOS/Railway** (not the sidecar).

- [ ] **Step 5: Commit (sidecar repo)**

```bash
git add .mcp.json .claude/skills/magnetos-runner .claude/skills/forum-mentions-finder
git commit -m "feat: magnetos-runner + forum-mentions-finder skills"
```

---

## Task 11: End-to-end verification

**Files:** none (manual).

- [ ] **Step 1: Single-client dry run via Test Run**

On `/agents/skills/<forum_mentions_finder id>/edit`, use the run form with a real `clientAccountId` (one that has `aiContext` + a linked project) and `clientName`. Confirm the live run panel streams sidecar frames and returns a one-line summary.

- [ ] **Step 2: Verify persistence**

Query the DB: `ForumMention` rows exist for that client; re-running does NOT duplicate them (dedup). If `N8N_SHEETS_WEBHOOK_BASE` is set, confirm the sheet tab got the rows.

- [ ] **Step 3: Verify the task + digest**

Confirm a MagnetOS task was created in the client's project. Temporarily set the schedule cron to `* * * * *` (every minute) with `targetScope=ALL_ACTIVE_CLIENTS`, wait one tick, confirm exactly one Discord digest posts and no double-fire. Restore the cron to `0 18 * * *`.

- [ ] **Step 4: Final full test suite**

Run: `npx jest && npx tsc --noEmit && npm run lint`
Expected: all pass.

---

## Notes / dependencies

- Reuses: `executeSkill` CLAUDE_CODE path + `sidecar.ts` `aiContext` injection (already built), `SkillRun.clientAccountId`, `notifyDiscord`, the `SystemSettings` singleton, the MCP write-helper pattern.
- The `CLAUDE_CODE` enum + `Skill.claudeCodeSkillName` are already in the DB (migration `20260728141522`).
- Single Railway instance caveat: the per-minute tick + skill worker share one process; fan-out runs inline in the tick (claim-first guards double-fire). Multi-replica would need DB-level locking.
