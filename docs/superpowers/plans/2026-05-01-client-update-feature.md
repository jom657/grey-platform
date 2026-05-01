# Client Update Feature — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a project-level "Send Client Update" flow where the AI agent linked to a project drafts a comprehensive progress email (completed / ongoing / issues), the team member edits and sends it via Gmail, and a project-side AI tab gives members a read-only invocation surface.

**Architecture:** Deterministic composer pipeline (column categorizer → pattern selector → parallel pattern-skill execution → final assembly LLM call) wrapped by two entry points (Project AI tab CTA + chat tool). New permission gate `requireProjectMembership` distinct from existing admin-only `requireAdminOrManager`. Email-only delivery via existing Gmail. Full design in `docs/superpowers/specs/2026-05-01-client-update-feature-design.md`.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 7, PostgreSQL, NextAuth.js 5, Zustand, shadcn/ui, Tailwind v4, @react-email/components, googleapis (Gmail), Anthropic SDK (Haiku for utility calls), Jest + ts-jest for unit tests, react-markdown + remark-gfm (already in deps; will add `marked` for server-side markdown→HTML).

**Phases:**
1. Schema migration (data model)
2. Permission helper (`requireProjectMembership`)
3. Origin tracking on existing AgentMessage / SkillRun creation paths
4. Composer pipeline (column categorizer, pattern selector, executor wrapper, final assembly, orchestrator)
5. Email templates (base layout, subcomponents, main template, server preview endpoint)
6. Send mechanics (extend Gmail attachments, sendClientUpdate action)
7. Project AI tab supporting actions (data fetchers)
8. Project AI tab UI (tab + 6 sub-panels)
9. Draft modal UI (modal + 6 sub-panels + send wiring)
10. Header CTA button
11. Chat tool integration (draft_client_update tool + ToolCallCard)
12. Floating Client Assistant on project pages
13. End-to-end manual verification

Each phase produces working, testable code. Commit after each task.

---

## Phase 0: Setup

### Task 0.1: Verify worktree & install new deps

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Confirm working in a feature branch / worktree**

```bash
git status
git rev-parse --abbrev-ref HEAD
```
Expected: a non-`main`, non-`staging` branch (e.g. `feat/client-update`). If on `staging`, create one:
```bash
git checkout -b feat/client-update
```

- [ ] **Step 2: Install `marked` (server-side markdown → HTML for email render)**

```bash
npm install marked
npm install -D @types/marked
```
Expected: `package.json` updated with `marked` in dependencies.

- [ ] **Step 3: Run lint + tsc baseline to confirm clean starting state**

```bash
npm run lint && npx tsc --noEmit
```
Expected: no errors. If errors exist before changes, fix or ignore as pre-existing.

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add marked for server-side markdown rendering"
```

---

## Phase 1: Schema migration

### Task 1.1: Update Prisma schema with new models, fields, and enum

**Files:**
- Modify: `prisma/schema.prisma`

- [ ] **Step 1: Add `UsageOrigin` enum at the bottom of the enums section**

In `prisma/schema.prisma`, near the other enums (e.g. after `enum SkillType`), add:

```prisma
enum UsageOrigin {
  AGENTS_TAB
  PROJECT_TAB
}

enum ClientUpdateStatus {
  SENT
  FAILED
}
```

- [ ] **Step 2: Add three new fields to `Client` model**

Locate `model Client { ... }` (around line 715). Add these fields just before `createdById`:

```prisma
  contactEmail     String?
  ccEmails         String[] @default([])
  preferredChannel String   @default("EMAIL")
```

Also add the new relation at the bottom of the model (alongside `projectLink`):

```prisma
  clientUpdates ClientUpdate[]
```

- [ ] **Step 3: Add `origin` to `AgentMessage` model**

Locate `model AgentMessage { ... }`. Add this field (near `cachedTokens`):

```prisma
  origin UsageOrigin @default(AGENTS_TAB)
```

- [ ] **Step 4: Add `origin` to `SkillRun` model**

Locate `model SkillRun { ... }`. Add:

```prisma
  origin UsageOrigin @default(AGENTS_TAB)
```

- [ ] **Step 5: Add `ClientUpdate` and `ClientUpdateTask` models at the end of the file**

```prisma
model ClientUpdate {
  id             String              @id @default(cuid())
  clientId       String
  projectId      String
  triggeredById  String
  channel        String              @default("EMAIL")
  recipientEmail String
  ccEmails       String[]            @default([])
  subject        String
  bodyMarkdown   String              @db.Text
  bodyHtml       String              @db.Text
  links          Json                @default("[]")
  attachmentRefs Json                @default("[]")
  skillsUsed     String[]            @default([])
  scopeSince     DateTime?
  status         ClientUpdateStatus
  errorMessage   String?
  sentAt         DateTime?
  createdAt      DateTime            @default(now())

  client      Client              @relation(fields: [clientId], references: [id], onDelete: Cascade)
  project     Project             @relation(fields: [projectId], references: [id], onDelete: Cascade)
  triggeredBy User                @relation("ClientUpdateTrigger", fields: [triggeredById], references: [id])
  taskLinks   ClientUpdateTask[]

  @@index([projectId, createdAt])
  @@index([clientId, status])
}

model ClientUpdateTask {
  id                     String       @id @default(cuid())
  clientUpdateId         String
  taskId                 String?
  taskTitle              String
  category               String
  columnName             String?
  subtasksDone           Int          @default(0)
  subtasksTotal          Int          @default(0)
  completedSubtaskTitles String[]     @default([])

  clientUpdate ClientUpdate @relation(fields: [clientUpdateId], references: [id], onDelete: Cascade)
  task         Task?        @relation(fields: [taskId], references: [id], onDelete: SetNull)

  @@index([taskId])
  @@unique([clientUpdateId, taskId])
}
```

- [ ] **Step 6: Add the inverse relations to `User`, `Project`, and `Task` models**

In `model User { ... }` add (alongside other relations):
```prisma
  triggeredClientUpdates ClientUpdate[] @relation("ClientUpdateTrigger")
```

In `model Project { ... }` add:
```prisma
  clientUpdates ClientUpdate[]
```

In `model Task { ... }` add:
```prisma
  clientUpdateLinks ClientUpdateTask[]
```

- [ ] **Step 7: Run `npx prisma format` to verify schema syntax**

```bash
npx prisma format
```
Expected: schema reformatted without errors.

- [ ] **Step 8: Generate the migration**

```bash
npx prisma migrate dev --name client_update_feature --create-only
```
Expected: a new folder `prisma/migrations/<timestamp>_client_update_feature/migration.sql`.

- [ ] **Step 9: Read the generated SQL and confirm it includes**:
  - `ALTER TABLE "Client" ADD COLUMN "contactEmail" TEXT, ADD COLUMN "ccEmails" TEXT[] DEFAULT ARRAY[]::TEXT[], ADD COLUMN "preferredChannel" TEXT DEFAULT 'EMAIL'`
  - `CREATE TYPE "UsageOrigin" AS ENUM ('AGENTS_TAB', 'PROJECT_TAB')`
  - `CREATE TYPE "ClientUpdateStatus" AS ENUM ('SENT', 'FAILED')`
  - `ALTER TABLE "AgentMessage" ADD COLUMN "origin" "UsageOrigin" NOT NULL DEFAULT 'AGENTS_TAB'`
  - `ALTER TABLE "SkillRun" ADD COLUMN "origin" "UsageOrigin" NOT NULL DEFAULT 'AGENTS_TAB'`
  - `CREATE TABLE "ClientUpdate" (...)`
  - `CREATE TABLE "ClientUpdateTask" (...)`
  - All foreign-key constraints and indexes

- [ ] **Step 10: Apply the migration**

```bash
npx prisma migrate dev
```
Expected: migration applied to the dev DB; Prisma client regenerated.

- [ ] **Step 11: Run tsc to confirm generated client types compile**

```bash
npx tsc --noEmit
```
Expected: no errors.

- [ ] **Step 12: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(db): client update feature schema

Add ClientUpdate + ClientUpdateTask models, UsageOrigin enum on
AgentMessage and SkillRun, contactEmail/ccEmails/preferredChannel
on Client."
```

---

## Phase 2: Permission helper

### Task 2.1: Add `requireProjectMembership` helper with unit tests

**Files:**
- Modify: `src/lib/agents/auth.ts`
- Test: `src/lib/agents/__tests__/auth.test.ts` (new)

- [ ] **Step 1: Write failing tests for the permission helper**

Create `src/lib/agents/__tests__/auth.test.ts`:

```ts
// Mock NextAuth + prisma so we can unit-test the helper logic.
jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
}))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
  },
}))
jest.mock('next/navigation', () => ({
  redirect: jest.fn(() => { throw new Error('REDIRECT') }),
}))

import { requireProjectMembership } from '@/lib/agents/auth'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'

const mAuth = auth as jest.MockedFunction<typeof auth>
const mProjectFind = (prisma.project.findUnique as jest.Mock)
const mUserFind = (prisma.user.findUnique as jest.Mock)

beforeEach(() => {
  jest.clearAllMocks()
})

describe('requireProjectMembership', () => {
  it('redirects when no session', async () => {
    mAuth.mockResolvedValue(null as any)
    await expect(requireProjectMembership('p1')).rejects.toThrow('REDIRECT')
  })

  it('throws Project not found when project missing', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as any)
    mProjectFind.mockResolvedValue(null)
    await expect(requireProjectMembership('p1')).rejects.toThrow('Project not found')
  })

  it('throws Forbidden when user is not member and not privileged', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as any)
    mProjectFind.mockResolvedValue({
      ownerId: 'someone-else',
      members: [{ id: 'other' }],
      clientLinks: [{ client: { id: 'c1' } }],
    })
    mUserFind.mockResolvedValue({ role: 'MEMBER' })
    await expect(requireProjectMembership('p1')).rejects.toThrow('Forbidden')
  })

  it('allows ADMIN even if not project member', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as any)
    mProjectFind.mockResolvedValue({
      ownerId: 'someone-else',
      members: [],
      clientLinks: [{ client: { id: 'c1', name: 'Acme' } }],
    })
    mUserFind.mockResolvedValue({ role: 'ADMIN' })
    const result = await requireProjectMembership('p1')
    expect(result.userId).toBe('u1')
    expect(result.client.id).toBe('c1')
    expect(result.origin).toBe('PROJECT_TAB')
  })

  it('allows project owner', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as any)
    mProjectFind.mockResolvedValue({
      ownerId: 'u1',
      members: [],
      clientLinks: [{ client: { id: 'c1' } }],
    })
    mUserFind.mockResolvedValue({ role: 'MEMBER' })
    const result = await requireProjectMembership('p1')
    expect(result.userId).toBe('u1')
  })

  it('allows project member', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as any)
    mProjectFind.mockResolvedValue({
      ownerId: 'other',
      members: [{ id: 'u1' }],
      clientLinks: [{ client: { id: 'c1' } }],
    })
    mUserFind.mockResolvedValue({ role: 'MEMBER' })
    const result = await requireProjectMembership('p1')
    expect(result.userId).toBe('u1')
  })

  it('throws when no client linked', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as any)
    mProjectFind.mockResolvedValue({
      ownerId: 'u1',
      members: [],
      clientLinks: [],
    })
    mUserFind.mockResolvedValue({ role: 'MEMBER' })
    await expect(requireProjectMembership('p1')).rejects.toThrow('No AI client linked')
  })

  it('returns first client when multiple links exist', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as any)
    mProjectFind.mockResolvedValue({
      ownerId: 'u1',
      members: [],
      clientLinks: [{ client: { id: 'c1' } }, { client: { id: 'c2' } }],
    })
    mUserFind.mockResolvedValue({ role: 'MEMBER' })
    const result = await requireProjectMembership('p1')
    expect(result.client.id).toBe('c1')
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
npx jest src/lib/agents/__tests__/auth.test.ts
```
Expected: all tests fail with "requireProjectMembership is not a function" or similar.

- [ ] **Step 3: Implement `requireProjectMembership` in `src/lib/agents/auth.ts`**

Append to the existing file:

```ts
export type ProjectInvocationContext = {
  userId: string
  projectId: string
  project: NonNullable<Awaited<ReturnType<typeof loadProjectWithLinks>>>
  client: NonNullable<Awaited<ReturnType<typeof loadProjectWithLinks>>>['clientLinks'][number]['client']
  origin: 'PROJECT_TAB'
}

async function loadProjectWithLinks(projectId: string) {
  return prisma.project.findUnique({
    where: { id: projectId },
    include: {
      members: { select: { id: true } },
      clientLinks: { include: { client: true } },
    },
  })
}

export async function requireProjectMembership(projectId: string): Promise<ProjectInvocationContext> {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const userId = session.user.id

  const project = await loadProjectWithLinks(projectId)
  if (!project) throw new Error('Project not found')

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  })
  const role = user?.role ?? ''
  const isPrivileged = role === 'ADMIN' || role === 'MANAGER'
  const isMember = project.ownerId === userId || project.members.some((m) => m.id === userId)
  if (!isPrivileged && !isMember) {
    throw new Error('Forbidden: not a project member')
  }

  if (project.clientLinks.length === 0) {
    throw new Error('No AI client linked to this project')
  }
  return {
    userId,
    projectId,
    project,
    client: project.clientLinks[0].client,
    origin: 'PROJECT_TAB',
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx jest src/lib/agents/__tests__/auth.test.ts
```
Expected: all 7 tests pass.

- [ ] **Step 5: Run tsc to verify compile**

```bash
npx tsc --noEmit
```
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/lib/agents/auth.ts src/lib/agents/__tests__/auth.test.ts
git commit -m "feat(agents): add requireProjectMembership permission helper

Distinct from requireAdminOrManager which gates configuration. This
helper gates project-side invocation actions: any project member can
chat, run skills, send client updates against the project's linked
client. Returns origin='PROJECT_TAB' so downstream calls attribute
spend correctly."
```

---

## Phase 3: Origin tracking wire-up

### Task 3.1: Find and identify all AgentMessage / SkillRun creation sites

**Files (READ-ONLY exploration):**
- Read: `src/lib/agents/agent-loop.ts`
- Read: `src/lib/agents/skills/executor.ts`
- Read: `src/actions/agents/conversations.ts` (or wherever conversations/messages are created)

- [ ] **Step 1: Grep for `agentMessage.create` and `skillRun.create` calls**

```bash
grep -rn "agentMessage.create\|skillRun.create" src/
```
Expected: list of sites that need an `origin` field passed in.

- [ ] **Step 2: For each site, identify the surface (agents-tab vs project-tab)**

Document each site as a comment in a scratch file (or just note in the next task). Most existing sites are agents-tab paths (admin invocation) — those default to `AGENTS_TAB` via the schema default. New project-tab paths will explicitly pass `PROJECT_TAB`.

- [ ] **Step 3: Confirm agent-loop's tool-call-derived SkillRun creation**

In `src/lib/agents/agent-loop.ts`, find where tool calls trigger SkillRuns. The plan: agent-loop accepts an `origin` param at the top level and threads it through to all SkillRun creation. Default `AGENTS_TAB`.

This is a planning step — no code change yet. Document findings.

### Task 3.2: Thread `origin` through agent-loop and skill executor signatures

**Files:**
- Modify: `src/lib/agents/agent-loop.ts`
- Modify: `src/lib/agents/skills/executor.ts`
- Modify: `src/lib/agents/queue.ts` (if SkillRuns are queued)

- [ ] **Step 1: Update `runAgentLoop` (or top-level export) signature in `agent-loop.ts`**

Find the main exported function (likely `runAgentLoop` or `streamAgentResponse`). Add an `origin: UsageOrigin` parameter. Default `'AGENTS_TAB'` for backwards compat.

```ts
import type { UsageOrigin } from '@prisma/client'

export interface AgentLoopOptions {
  // ...existing fields
  origin?: UsageOrigin   // default 'AGENTS_TAB'
}
```

- [ ] **Step 2: Pass `origin` to every `agentMessage.create` call inside the loop**

Each `prisma.agentMessage.create({ data: { ... } })` adds `origin: options.origin ?? 'AGENTS_TAB'` to the data block.

- [ ] **Step 3: Pass `origin` to every `skillRun.create` call inside the loop (e.g. when a tool call triggers a skill)**

Same pattern. Tool-derived SkillRuns inherit origin from the parent message that triggered them.

- [ ] **Step 4: Update `executeSkill` in `src/lib/agents/skills/executor.ts`**

The `SkillRun` row is already loaded by the function. The `origin` field is set by the *caller* who creates the run. No change to `executeSkill` itself; ensure callers always set `origin`.

- [ ] **Step 5: Find queue.ts if SkillRuns are queued and pass origin through the job payload**

```bash
grep -n "skillRun\|SkillRun" src/lib/agents/queue.ts
```
If queue jobs include `origin` in payload, pass through. Otherwise note that queued skills inherit from their `SkillRun` row at creation.

- [ ] **Step 6: Verify all call sites compile**

```bash
npx tsc --noEmit
```
Expected: no errors. Any caller that creates an AgentMessage or SkillRun without `origin` is fine because of the schema default.

- [ ] **Step 7: Commit**

```bash
git add src/lib/agents/
git commit -m "feat(agents): thread UsageOrigin through agent-loop and skill executor

Top-level entry points accept origin (default AGENTS_TAB). All
AgentMessage and SkillRun rows created during a session inherit it.
Project-tab invocations will pass PROJECT_TAB; admin-side defaults
remain AGENTS_TAB."
```

---

## Phase 4: Composer pipeline

### Task 4.1: Define types in `src/lib/agents/client-updates/types.ts`

**Files:**
- Create: `src/lib/agents/client-updates/types.ts`

- [ ] **Step 1: Write the types module**

```ts
// src/lib/agents/client-updates/types.ts
import type { UsageOrigin } from '@prisma/client'

export type TaskCategory = 'completed' | 'ongoing' | 'issue' | 'skip'

export interface ComposeInput {
  clientId: string
  projectId: string
  origin: UsageOrigin
  triggeredById: string
  scope?: {
    since?: Date | null
    includeOngoing?: boolean
    includeIssues?: boolean
    includeCompleted?: boolean
  }
}

export interface TaskBreakdownEntry {
  taskId: string
  taskTitle: string
  category: TaskCategory
  columnName: string
  subtasksDone: number
  subtasksTotal: number
  completedSubtaskTitles: string[]
}

export interface DraftLink {
  label: string
  url: string
}

export interface DraftPayload {
  subject: string
  bodyMarkdown: string
  links: DraftLink[]
  suggestedAttachmentIds: string[]
  taskBreakdown: TaskBreakdownEntry[]
  skillsUsed: string[]
}

export type AttachmentMode = 'inline' | 'file'

export interface AttachmentRef {
  attachmentId: string
  mode: AttachmentMode
}
```

- [ ] **Step 2: Verify compile**

```bash
npx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add src/lib/agents/client-updates/types.ts
git commit -m "feat(client-updates): types for composer pipeline"
```

### Task 4.2: Column categorizer with tests

**Files:**
- Create: `src/lib/agents/client-updates/column-categorizer.ts`
- Test: `src/lib/agents/__tests__/column-categorizer.test.ts`

- [ ] **Step 1: Write failing tests for `parseCategorizerResponse`**

The categorizer's pure-logic core is the parser of the LLM JSON response. Test that.

```ts
// src/lib/agents/__tests__/column-categorizer.test.ts
import { parseCategorizerResponse, applyCategoryDefaults } from '@/lib/agents/client-updates/column-categorizer'

describe('parseCategorizerResponse', () => {
  it('parses a valid JSON response into a column→category map', () => {
    const raw = '{"To Do": "skip", "In Progress": "ongoing", "Done": "completed"}'
    const result = parseCategorizerResponse(raw, ['To Do', 'In Progress', 'Done'])
    expect(result).toEqual({ 'To Do': 'skip', 'In Progress': 'ongoing', 'Done': 'completed' })
  })

  it('strips markdown code fences from the LLM output', () => {
    const raw = '```json\n{"Done": "completed"}\n```'
    const result = parseCategorizerResponse(raw, ['Done'])
    expect(result).toEqual({ Done: 'completed' })
  })

  it('rejects unknown category values and defaults them to skip', () => {
    const raw = '{"Done": "shipped"}'
    const result = parseCategorizerResponse(raw, ['Done'])
    expect(result).toEqual({ Done: 'skip' })
  })

  it('returns null on completely malformed JSON', () => {
    expect(parseCategorizerResponse('not json', ['Done'])).toBeNull()
  })
})

describe('applyCategoryDefaults', () => {
  it('fills missing columns with skip', () => {
    const partial = { Done: 'completed' as const }
    const result = applyCategoryDefaults(partial, ['Done', 'To Do', 'In Progress'])
    expect(result).toEqual({ Done: 'completed', 'To Do': 'skip', 'In Progress': 'skip' })
  })

  it('returns ongoing for all columns when input is null', () => {
    const result = applyCategoryDefaults(null, ['Done', 'In Progress'])
    expect(result).toEqual({ Done: 'ongoing', 'In Progress': 'ongoing' })
  })
})
```

- [ ] **Step 2: Run tests to verify failure**

```bash
npx jest src/lib/agents/__tests__/column-categorizer.test.ts
```
Expected: all fail.

- [ ] **Step 3: Implement `column-categorizer.ts`**

```ts
// src/lib/agents/client-updates/column-categorizer.ts
import { getProvider } from '@/lib/agents/providers'
import type { TaskCategory } from './types'

const VALID_CATEGORIES: ReadonlyArray<TaskCategory> = ['completed', 'ongoing', 'issue', 'skip']

export function parseCategorizerResponse(
  raw: string,
  knownColumns: string[]
): Record<string, TaskCategory> | null {
  // Strip markdown code fences
  const stripped = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(stripped)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null

  const result: Record<string, TaskCategory> = {}
  for (const col of knownColumns) {
    const v = (parsed as Record<string, unknown>)[col]
    if (typeof v === 'string' && (VALID_CATEGORIES as readonly string[]).includes(v)) {
      result[col] = v as TaskCategory
    } else if (col in (parsed as Record<string, unknown>)) {
      // Column was returned but value invalid → skip
      result[col] = 'skip'
    }
    // Missing column: not added; applyCategoryDefaults fills it
  }
  return result
}

export function applyCategoryDefaults(
  partial: Record<string, TaskCategory> | null,
  knownColumns: string[]
): Record<string, TaskCategory> {
  if (partial === null) {
    // Total failure: default everything to ongoing so member sees them.
    return Object.fromEntries(knownColumns.map((c) => [c, 'ongoing'])) as Record<string, TaskCategory>
  }
  const result: Record<string, TaskCategory> = { ...partial }
  for (const col of knownColumns) {
    if (!(col in result)) result[col] = 'skip'
  }
  return result
}

export async function categorizeColumns(columnNames: string[]): Promise<Record<string, TaskCategory>> {
  if (columnNames.length === 0) return {}
  const provider = await getProvider('ANTHROPIC')
  try {
    const result = await provider.chat({
      model: 'claude-haiku-4-5-20251001',
      system:
        'You map kanban column names to one of these categories for client reporting: completed, ongoing, issue, skip. Return JSON only — an object mapping each column name to a category. No prose, no code fences.',
      messages: [{ role: 'user', content: `Columns: ${JSON.stringify(columnNames)}` }],
      maxTokens: 512,
      temperature: 0,
      enablePromptCaching: false,
    })
    const parsed = parseCategorizerResponse(result.content, columnNames)
    return applyCategoryDefaults(parsed, columnNames)
  } catch {
    return applyCategoryDefaults(null, columnNames)
  }
}
```

- [ ] **Step 4: Run tests, expect pass**

```bash
npx jest src/lib/agents/__tests__/column-categorizer.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/lib/agents/client-updates/column-categorizer.ts src/lib/agents/__tests__/column-categorizer.test.ts
git commit -m "feat(client-updates): column categorizer (Haiku, batched)"
```

### Task 4.3: Pattern selector with tests

**Files:**
- Create: `src/lib/agents/client-updates/pattern-selector.ts`
- Test: `src/lib/agents/__tests__/pattern-selector.test.ts`

- [ ] **Step 1: Write failing tests for the parser**

```ts
// src/lib/agents/__tests__/pattern-selector.test.ts
import { parseSelectorResponse } from '@/lib/agents/client-updates/pattern-selector'

describe('parseSelectorResponse', () => {
  it('parses a JSON map of taskId → skillIds', () => {
    const raw = '{"task1": ["sk1", "sk2"], "task2": []}'
    const result = parseSelectorResponse(raw, ['task1', 'task2'], ['sk1', 'sk2', 'sk3'])
    expect(result).toEqual({ task1: ['sk1', 'sk2'], task2: [] })
  })

  it('filters out unknown skill IDs', () => {
    const raw = '{"task1": ["sk1", "unknown"]}'
    const result = parseSelectorResponse(raw, ['task1'], ['sk1', 'sk2'])
    expect(result).toEqual({ task1: ['sk1'] })
  })

  it('omits unknown task IDs from output', () => {
    const raw = '{"task1": ["sk1"], "ghost": ["sk1"]}'
    const result = parseSelectorResponse(raw, ['task1'], ['sk1'])
    expect(result).toEqual({ task1: ['sk1'] })
  })

  it('returns empty map on malformed JSON', () => {
    expect(parseSelectorResponse('nope', ['t1'], ['sk1'])).toEqual({ t1: [] })
  })
})
```

- [ ] **Step 2: Run tests, verify fail**

```bash
npx jest src/lib/agents/__tests__/pattern-selector.test.ts
```

- [ ] **Step 3: Implement `pattern-selector.ts`**

```ts
// src/lib/agents/client-updates/pattern-selector.ts
import prisma from '@/lib/prisma'
import { getProvider } from '@/lib/agents/providers'

export function parseSelectorResponse(
  raw: string,
  knownTaskIds: string[],
  knownSkillIds: string[]
): Record<string, string[]> {
  const stripped = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(stripped)
  } catch {
    return Object.fromEntries(knownTaskIds.map((t) => [t, []]))
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return Object.fromEntries(knownTaskIds.map((t) => [t, []]))
  }
  const skillSet = new Set(knownSkillIds)
  const result: Record<string, string[]> = {}
  for (const taskId of knownTaskIds) {
    const v = (parsed as Record<string, unknown>)[taskId]
    if (Array.isArray(v)) {
      result[taskId] = v.filter((s): s is string => typeof s === 'string' && skillSet.has(s))
    } else {
      result[taskId] = []
    }
  }
  return result
}

export interface SelectorTaskInput {
  id: string
  title: string
  description: string | null
}

export async function loadCandidatePatternSkills() {
  return prisma.skill.findMany({
    where: {
      enabled: true,
      skillType: 'PROMPT_ONLY',
      name: { startsWith: 'client-update-' },
    },
    select: { id: true, name: true, displayName: true, description: true },
  })
}

export async function selectPatternsForTasks(
  tasks: SelectorTaskInput[]
): Promise<Record<string, string[]>> {
  if (tasks.length === 0) return {}
  const skills = await loadCandidatePatternSkills()
  if (skills.length === 0) return Object.fromEntries(tasks.map((t) => [t.id, []]))

  const provider = await getProvider('ANTHROPIC')
  const skillsBlob = skills.map((s) => `- ${s.id}: "${s.displayName}" — ${s.description}`).join('\n')
  const tasksBlob = tasks.map((t) => `- ${t.id}: "${t.title}" — ${t.description ?? ''}`).join('\n')
  try {
    const result = await provider.chat({
      model: 'claude-haiku-4-5-20251001',
      system:
        'For each completed task, choose which client-update statement-pattern skills apply. Return JSON only — an object mapping each task id to an array of applicable skill ids. Empty array if none apply. No prose, no code fences.',
      messages: [
        {
          role: 'user',
          content: `Available skills:\n${skillsBlob}\n\nTasks:\n${tasksBlob}\n\nReturn JSON.`,
        },
      ],
      maxTokens: 1024,
      temperature: 0,
      enablePromptCaching: false,
    })
    return parseSelectorResponse(
      result.content,
      tasks.map((t) => t.id),
      skills.map((s) => s.id)
    )
  } catch {
    return Object.fromEntries(tasks.map((t) => [t.id, []]))
  }
}
```

- [ ] **Step 4: Run tests, expect pass**

```bash
npx jest src/lib/agents/__tests__/pattern-selector.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/lib/agents/client-updates/pattern-selector.ts src/lib/agents/__tests__/pattern-selector.test.ts
git commit -m "feat(client-updates): pattern selector picks applicable client-update-* skills"
```

### Task 4.4: Pattern executor wrapper

**Files:**
- Create: `src/lib/agents/client-updates/pattern-executor.ts`

- [ ] **Step 1: Implement (no LLM in this layer; just orchestrates parallel SkillRun creation + execution)**

```ts
// src/lib/agents/client-updates/pattern-executor.ts
import prisma from '@/lib/prisma'
import { executeSkill } from '@/lib/agents/skills/executor'
import type { UsageOrigin } from '@prisma/client'

export interface PatternExecuteInput {
  clientId: string
  origin: UsageOrigin
  // For each task, the list of skillIds to run for it.
  taskSkillMap: Record<string, string[]>
  // Per-task input passed into each skill's promptTemplate.
  taskInputs: Record<string, Record<string, unknown>>
}

export interface PatternExecuteResult {
  // For each (taskId, skillId), the resulting statement string (or null on failure).
  statements: Array<{
    taskId: string
    skillId: string
    text: string | null
    error?: string
  }>
}

export async function executePatterns(
  input: PatternExecuteInput
): Promise<PatternExecuteResult> {
  // Flatten into a list of jobs.
  const jobs: Array<{ taskId: string; skillId: string }> = []
  for (const [taskId, skillIds] of Object.entries(input.taskSkillMap)) {
    for (const skillId of skillIds) {
      jobs.push({ taskId, skillId })
    }
  }

  // Create SkillRun rows up front (queued state), then execute in parallel.
  const runs = await Promise.all(
    jobs.map((job) =>
      prisma.skillRun.create({
        data: {
          clientId: input.clientId,
          skillId: job.skillId,
          skillName: '',  // backfilled by executor; or we can pre-load skill.name
          input: input.taskInputs[job.taskId] ?? {},
          status: 'QUEUED',
          origin: input.origin,
        },
      })
    )
  )

  const results = await Promise.all(
    runs.map(async (run, i) => {
      const job = jobs[i]
      try {
        const out = await executeSkill(run.id)
        if (!out.success || typeof out.result !== 'string') {
          return { taskId: job.taskId, skillId: job.skillId, text: null, error: out.error }
        }
        return { taskId: job.taskId, skillId: job.skillId, text: out.result }
      } catch (err) {
        return {
          taskId: job.taskId,
          skillId: job.skillId,
          text: null,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    })
  )

  return { statements: results }
}
```

- [ ] **Step 2: Verify tsc**

```bash
npx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add src/lib/agents/client-updates/pattern-executor.ts
git commit -m "feat(client-updates): parallel pattern-skill executor"
```

### Task 4.5: Final assembly composer

**Files:**
- Create: `src/lib/agents/client-updates/final-assembly.ts`
- Test: `src/lib/agents/__tests__/final-assembly.test.ts`

- [ ] **Step 1: Write failing tests for response parser**

```ts
// src/lib/agents/__tests__/final-assembly.test.ts
import { parseAssemblyResponse } from '@/lib/agents/client-updates/final-assembly'

describe('parseAssemblyResponse', () => {
  it('parses well-formed assembly response', () => {
    const raw = JSON.stringify({
      subject: 'SEO update for Acme',
      bodyMarkdown: '## Done\n- foo',
      links: [{ label: 'GBP', url: 'https://x' }],
      suggestedAttachmentIds: ['a1', 'a2'],
    })
    const result = parseAssemblyResponse(raw)
    expect(result?.subject).toBe('SEO update for Acme')
    expect(result?.links).toHaveLength(1)
  })

  it('returns null on malformed JSON', () => {
    expect(parseAssemblyResponse('garbage')).toBeNull()
  })

  it('coerces missing fields to safe defaults', () => {
    const raw = JSON.stringify({ subject: 'x', bodyMarkdown: 'y' })
    const result = parseAssemblyResponse(raw)
    expect(result?.links).toEqual([])
    expect(result?.suggestedAttachmentIds).toEqual([])
  })
})
```

- [ ] **Step 2: Run, verify fail**

```bash
npx jest src/lib/agents/__tests__/final-assembly.test.ts
```

- [ ] **Step 3: Implement `final-assembly.ts`**

```ts
// src/lib/agents/client-updates/final-assembly.ts
import prisma from '@/lib/prisma'
import { getProvider } from '@/lib/agents/providers'
import type { TaskBreakdownEntry, DraftLink, ComposeInput } from './types'

export interface AssemblyParsed {
  subject: string
  bodyMarkdown: string
  links: DraftLink[]
  suggestedAttachmentIds: string[]
}

export function parseAssemblyResponse(raw: string): AssemblyParsed | null {
  const stripped = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(stripped)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const obj = parsed as Record<string, unknown>
  if (typeof obj.subject !== 'string' || typeof obj.bodyMarkdown !== 'string') return null
  const links = Array.isArray(obj.links)
    ? obj.links.flatMap((l) => {
        if (typeof l === 'object' && l !== null) {
          const ll = l as Record<string, unknown>
          if (typeof ll.label === 'string' && typeof ll.url === 'string') {
            return [{ label: ll.label, url: ll.url }]
          }
        }
        return []
      })
    : []
  const suggestedAttachmentIds = Array.isArray(obj.suggestedAttachmentIds)
    ? obj.suggestedAttachmentIds.filter((s): s is string => typeof s === 'string')
    : []
  return { subject: obj.subject, bodyMarkdown: obj.bodyMarkdown, links, suggestedAttachmentIds }
}

export interface AssemblyInput {
  clientName: string
  toneOfVoice: string | null
  targetAudience: string | null
  agencyName: string
  triggeredByName: string | null
  taskBreakdown: TaskBreakdownEntry[]
  patternStatements: Array<{ taskId: string; skillId: string; text: string }>
  candidateAttachmentIds: string[]
  candidateLinks: DraftLink[]
  origin: ComposeInput['origin']
  clientId: string
  conversationId?: string | null
}

export async function runFinalAssembly(input: AssemblyInput): Promise<AssemblyParsed> {
  const provider = await getProvider('ANTHROPIC')
  const completed = input.taskBreakdown.filter((t) => t.category === 'completed')
  const ongoing = input.taskBreakdown.filter((t) => t.category === 'ongoing')
  const issues = input.taskBreakdown.filter((t) => t.category === 'issue')

  const completedSection = completed
    .map((t) => {
      const stmts = input.patternStatements
        .filter((s) => s.taskId === t.taskId)
        .map((s) => s.text)
        .join('\n')
      return `- ${t.taskTitle}\n${stmts || '  (no pattern statement — describe briefly)'}`
    })
    .join('\n\n')
  const ongoingSection = ongoing
    .map(
      (t) =>
        `- ${t.taskTitle} (${t.subtasksDone}/${t.subtasksTotal} steps done)\n  Completed: ${t.completedSubtaskTitles.join(', ') || 'none yet'}`
    )
    .join('\n')
  const issuesSection = issues.map((t) => `- ${t.taskTitle} (column: ${t.columnName})`).join('\n')

  const userPrompt = `Client: ${input.clientName}
Tone: ${input.toneOfVoice ?? 'professional, friendly'}
Audience: ${input.targetAudience ?? 'small-business owner'}
Agency: ${input.agencyName}
Reporter: ${input.triggeredByName ?? 'the team'}

Completed tasks (with pre-written voice statements):
${completedSection || '(none)'}

In-progress tasks:
${ongoingSection || '(none)'}

Issues:
${issuesSection || '(none)'}

Candidate links the email could reference: ${JSON.stringify(input.candidateLinks)}
Candidate attachment IDs available: ${JSON.stringify(input.candidateAttachmentIds)}

Return ONE JSON object with keys: subject (string), bodyMarkdown (string),
links (array of {label, url}), suggestedAttachmentIds (array of attachment id strings).
Use the pre-written voice statements verbatim where given. Open with one warm sentence
addressed to the client by first name; close with a brief sign-off from the reporter.
No code fences, no commentary outside the JSON.`

  const result = await provider.chat({
    model: 'claude-haiku-4-5-20251001',
    system:
      'You compose a client progress email in the agency voice. Output JSON only.',
    messages: [{ role: 'user', content: userPrompt }],
    maxTokens: 2048,
    temperature: 0.3,
    enablePromptCaching: false,
  })

  const parsed = parseAssemblyResponse(result.content)
  if (!parsed) {
    // Fallback: return a minimal draft that the member can edit.
    return {
      subject: `${input.clientName} — Progress Update`,
      bodyMarkdown: 'Hi,\n\nQuick update on progress this week.\n\n_Composer fallback: please edit before sending._',
      links: input.candidateLinks,
      suggestedAttachmentIds: input.candidateAttachmentIds,
    }
  }
  return parsed
}
```

- [ ] **Step 4: Run tests, expect pass**

```bash
npx jest src/lib/agents/__tests__/final-assembly.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/lib/agents/client-updates/final-assembly.ts src/lib/agents/__tests__/final-assembly.test.ts
git commit -m "feat(client-updates): final-assembly LLM call returning structured DraftPayload pieces"
```

### Task 4.6: composer orchestrator

**Files:**
- Create: `src/lib/agents/client-updates/composer.ts`

- [ ] **Step 1: Implement the orchestrator**

```ts
// src/lib/agents/client-updates/composer.ts
import prisma from '@/lib/prisma'
import { categorizeColumns } from './column-categorizer'
import { selectPatternsForTasks } from './pattern-selector'
import { executePatterns } from './pattern-executor'
import { runFinalAssembly } from './final-assembly'
import type { ComposeInput, DraftPayload, TaskBreakdownEntry, TaskCategory } from './types'

const AGENCY_NAME = process.env.AGENCY_NAME ?? 'Magnet Marketing'

export async function composeClientUpdate(input: ComposeInput): Promise<DraftPayload> {
  // 1. Load context
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: input.projectId },
    include: {
      columns: true,
      tasks: {
        include: { subtasks: true, attachments: true, comments: { take: 5, orderBy: { createdAt: 'desc' } } },
      },
    },
  })
  const client = await prisma.client.findUniqueOrThrow({ where: { id: input.clientId } })
  const triggeredBy = await prisma.user.findUnique({
    where: { id: input.triggeredById },
    select: { name: true, email: true },
  })

  // Determine `since` default: most recent SENT update.
  let since: Date | null | undefined = input.scope?.since
  if (since === undefined) {
    const last = await prisma.clientUpdate.findFirst({
      where: { projectId: input.projectId, status: 'SENT' },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true },
    })
    since = last?.sentAt ?? null
  }

  // 2. Categorize columns
  const columnNames = project.columns.map((c) => c.name)
  const colCategoryMap = await categorizeColumns(columnNames)

  // Build task breakdown
  const taskBreakdown: TaskBreakdownEntry[] = project.tasks.map((task) => {
    const col = project.columns.find((c) => c.id === task.columnId)
    const colName = col?.name ?? '(unknown)'
    let category: TaskCategory = colCategoryMap[colName] ?? 'skip'
    // Apply since-cutoff to completed: if older than `since`, downgrade to skip.
    if (category === 'completed' && since && task.updatedAt < since) {
      category = 'skip'
    }
    const completedSubtasks = task.subtasks.filter((s) => s.completed)
    return {
      taskId: task.id,
      taskTitle: task.title,
      category,
      columnName: colName,
      subtasksDone: completedSubtasks.length,
      subtasksTotal: task.subtasks.length,
      completedSubtaskTitles: completedSubtasks.map((s) => s.title),
    }
  })

  // 3. Pattern selection on completed tasks only
  const completedTasks = taskBreakdown.filter((t) => t.category === 'completed')
  const taskInputsForSelector = completedTasks.map((t) => {
    const full = project.tasks.find((p) => p.id === t.taskId)!
    return { id: t.taskId, title: t.taskTitle, description: full.description }
  })
  const taskSkillMap = await selectPatternsForTasks(taskInputsForSelector)

  // 4. Pattern execution
  const taskInputs: Record<string, Record<string, unknown>> = {}
  for (const t of completedTasks) {
    const full = project.tasks.find((p) => p.id === t.taskId)!
    taskInputs[t.taskId] = {
      task_title: t.taskTitle,
      task_description: full.description ?? '',
      completed_subtasks: t.completedSubtaskTitles.join(', '),
      client_name: client.name,
      tone_of_voice: client.toneOfVoice ?? '',
    }
  }
  const execResult = await executePatterns({
    clientId: input.clientId,
    origin: input.origin,
    taskSkillMap,
    taskInputs,
  })

  // 5. Final assembly
  const candidateAttachmentIds = Array.from(
    new Set(
      project.tasks.flatMap((t) =>
        taskBreakdown.find((tb) => tb.taskId === t.id && (tb.category === 'completed' || tb.category === 'ongoing'))
          ? t.attachments.map((a) => a.id)
          : []
      )
    )
  )
  const candidateLinks: { label: string; url: string }[] = []  // composer LLM can extend; we seed empty for now

  const successfulStatements = execResult.statements.filter((s) => s.text != null) as Array<{
    taskId: string
    skillId: string
    text: string
  }>

  const assembled = await runFinalAssembly({
    clientName: client.name,
    toneOfVoice: client.toneOfVoice,
    targetAudience: client.targetAudience,
    agencyName: AGENCY_NAME,
    triggeredByName: triggeredBy?.name ?? null,
    taskBreakdown,
    patternStatements: successfulStatements,
    candidateAttachmentIds,
    candidateLinks,
    origin: input.origin,
    clientId: input.clientId,
  })

  const skillsUsed = Array.from(new Set(successfulStatements.map((s) => s.skillId)))
  return {
    subject: assembled.subject,
    bodyMarkdown: assembled.bodyMarkdown,
    links: assembled.links,
    suggestedAttachmentIds: assembled.suggestedAttachmentIds.filter((id) => candidateAttachmentIds.includes(id)),
    taskBreakdown,
    skillsUsed,
  }
}
```

- [ ] **Step 2: Verify tsc**

```bash
npx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add src/lib/agents/client-updates/composer.ts
git commit -m "feat(client-updates): composer orchestrator wires all 5 steps"
```

---

## Phase 5: Email templates

### Task 5.1: Markdown utility

**Files:**
- Create: `src/lib/markdown.ts`
- Test: `src/lib/__tests__/markdown.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// src/lib/__tests__/markdown.test.ts
import { renderMarkdownToHtml, renderMarkdownToPlainText } from '@/lib/markdown'

describe('renderMarkdownToHtml', () => {
  it('renders headings and bold', () => {
    const html = renderMarkdownToHtml('## Title\n\n**bold**')
    expect(html).toContain('<h2')
    expect(html).toContain('<strong>bold</strong>')
  })

  it('renders bullet lists', () => {
    const html = renderMarkdownToHtml('- one\n- two')
    expect(html).toContain('<ul>')
    expect(html).toContain('<li>one</li>')
  })
})

describe('renderMarkdownToPlainText', () => {
  it('strips formatting', () => {
    const text = renderMarkdownToPlainText('## Title\n\n**bold** and _italic_')
    expect(text).not.toContain('#')
    expect(text).not.toContain('*')
    expect(text).toContain('Title')
    expect(text).toContain('bold')
    expect(text).toContain('italic')
  })

  it('keeps links as Label (url)', () => {
    const text = renderMarkdownToPlainText('See [docs](https://x)')
    expect(text).toContain('docs (https://x)')
  })
})
```

- [ ] **Step 2: Run, expect fail**

```bash
npx jest src/lib/__tests__/markdown.test.ts
```

- [ ] **Step 3: Implement `markdown.ts`**

```ts
// src/lib/markdown.ts
import { marked } from 'marked'

marked.setOptions({ gfm: true, breaks: false })

export function renderMarkdownToHtml(md: string): string {
  return marked.parse(md, { async: false }) as string
}

export function renderMarkdownToPlainText(md: string): string {
  // Replace links [label](url) with "label (url)"
  let s = md.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
  // Strip headings markers
  s = s.replace(/^#{1,6}\s+/gm, '')
  // Strip bold/italic markers
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1')
  s = s.replace(/\*([^*]+)\*/g, '$1')
  s = s.replace(/_([^_]+)_/g, '$1')
  // Strip backtick code
  s = s.replace(/`([^`]+)`/g, '$1')
  // Normalize bullets
  s = s.replace(/^[-*+]\s+/gm, '• ')
  return s
}
```

- [ ] **Step 4: Run, expect pass**

```bash
npx jest src/lib/__tests__/markdown.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/lib/markdown.ts src/lib/__tests__/markdown.test.ts
git commit -m "feat(lib): markdown to html and plain-text helpers"
```

### Task 5.2: Email template — base layout

**Files:**
- Create: `src/lib/email-templates/client-update/base-layout.tsx`

- [ ] **Step 1: Write the layout component**

```tsx
// src/lib/email-templates/client-update/base-layout.tsx
import {
  Body, Container, Head, Hr, Html, Img, Preview, Section, Text,
} from '@react-email/components'
import * as React from 'react'

interface Props {
  previewText?: string
  agencyName: string
  agencyLogoUrl?: string | null
  agencyPrimaryColor?: string
  children: React.ReactNode
}

export function ClientUpdateBaseLayout({
  previewText,
  agencyName,
  agencyLogoUrl,
  agencyPrimaryColor = '#0EA5E9',
  children,
}: Props) {
  return (
    <Html>
      <Head />
      {previewText && <Preview>{previewText}</Preview>}
      <Body style={main}>
        <Container style={container}>
          <Section style={{ ...header, borderBottomColor: agencyPrimaryColor }}>
            {agencyLogoUrl
              ? <Img src={agencyLogoUrl} alt={agencyName} width={140} style={{ display: 'block' }} />
              : <Text style={{ ...logoText, color: agencyPrimaryColor }}>{agencyName}</Text>}
          </Section>
          <Section style={content}>{children}</Section>
          <Hr style={hr} />
          <Section style={footer}>
            <Text style={footerText}>
              {agencyName} · Reply to this email if you have questions.
            </Text>
            <Text style={footerSmall}>Powered by MagnetOS</Text>
          </Section>
        </Container>
      </Body>
    </Html>
  )
}

const main = { backgroundColor: '#f4f6f8', fontFamily: '-apple-system, "Segoe UI", Roboto, sans-serif' }
const container = { backgroundColor: '#ffffff', margin: '0 auto', maxWidth: '640px', padding: '0' }
const header = { padding: '24px', borderBottom: '3px solid' }
const logoText = { fontSize: '22px', fontWeight: 700, margin: 0 }
const content = { padding: '24px' }
const hr = { borderColor: '#e6ebf1', margin: '0 24px' }
const footer = { padding: '16px 24px 24px' }
const footerText = { color: '#5b6b7a', fontSize: '13px', margin: '0 0 4px 0' }
const footerSmall = { color: '#9aa6b2', fontSize: '11px', margin: 0 }
```

- [ ] **Step 2: Verify tsc**

```bash
npx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add src/lib/email-templates/client-update/base-layout.tsx
git commit -m "feat(email): client-update base layout (agency-branded)"
```

### Task 5.3: Email template — subcomponents

**Files:**
- Create: `src/lib/email-templates/client-update/components/section-header.tsx`
- Create: `src/lib/email-templates/client-update/components/task-list.tsx`
- Create: `src/lib/email-templates/client-update/components/links-block.tsx`
- Create: `src/lib/email-templates/client-update/components/attachments-block.tsx`

- [ ] **Step 1: section-header.tsx**

```tsx
// src/lib/email-templates/client-update/components/section-header.tsx
import { Text } from '@react-email/components'
import * as React from 'react'

export function SectionHeader({ icon, label }: { icon: string; label: string }) {
  return <Text style={style}>{icon} {label}</Text>
}
const style = {
  fontSize: '15px', fontWeight: 700, margin: '24px 0 8px 0', color: '#1f2a37',
}
```

- [ ] **Step 2: task-list.tsx**

```tsx
// src/lib/email-templates/client-update/components/task-list.tsx
import { Text } from '@react-email/components'
import * as React from 'react'

export interface TaskListEntry {
  taskTitle: string
  // For completed: pre-rendered HTML statement (already markdown→HTML).
  statementHtml?: string
  // For ongoing: subtask progress.
  subtasksDone?: number
  subtasksTotal?: number
  completedSubtaskTitles?: string[]
  // For issues: brief context line.
  issueLine?: string
}

export function TaskList({ entries, mode }: { entries: TaskListEntry[]; mode: 'completed' | 'ongoing' | 'issue' }) {
  if (entries.length === 0) return null
  return (
    <>
      {entries.map((e, i) => (
        <div key={i} style={{ marginBottom: '14px' }}>
          <Text style={titleStyle}>{e.taskTitle}</Text>
          {mode === 'completed' && e.statementHtml && (
            <div style={bodyStyle} dangerouslySetInnerHTML={{ __html: e.statementHtml }} />
          )}
          {mode === 'ongoing' && (
            <div style={bodyStyle}>
              <Text style={progressStyle}>
                {e.subtasksDone ?? 0} of {e.subtasksTotal ?? 0} steps done
              </Text>
              {(e.completedSubtaskTitles ?? []).length > 0 && (
                <ul style={ulStyle}>
                  {(e.completedSubtaskTitles ?? []).map((s, j) => <li key={j} style={liStyle}>✓ {s}</li>)}
                </ul>
              )}
            </div>
          )}
          {mode === 'issue' && e.issueLine && <Text style={bodyText}>{e.issueLine}</Text>}
        </div>
      ))}
    </>
  )
}

const titleStyle = { fontWeight: 600, fontSize: '14px', color: '#1f2a37', margin: '0 0 4px 0' }
const bodyStyle = { fontSize: '14px', color: '#374151', lineHeight: '1.55' }
const bodyText = { ...bodyStyle, margin: '0' }
const progressStyle = { fontSize: '13px', color: '#5b6b7a', fontStyle: 'italic', margin: '0 0 4px 0' }
const ulStyle = { paddingLeft: '20px', margin: '4px 0' }
const liStyle = { fontSize: '13px', color: '#374151', margin: '2px 0' }
```

- [ ] **Step 3: links-block.tsx**

```tsx
// src/lib/email-templates/client-update/components/links-block.tsx
import { Button, Section } from '@react-email/components'
import * as React from 'react'

export function LinksBlock({ links, color }: { links: { label: string; url: string }[]; color: string }) {
  if (!links.length) return null
  return (
    <Section style={{ margin: '20px 0' }}>
      {links.map((l, i) => (
        <Button
          key={i}
          href={l.url}
          style={{
            backgroundColor: color, color: '#fff', padding: '10px 18px',
            borderRadius: '6px', textDecoration: 'none', fontSize: '14px',
            fontWeight: 600, display: 'block', textAlign: 'center', margin: '6px 0',
          }}
        >
          {l.label}
        </Button>
      ))}
    </Section>
  )
}
```

- [ ] **Step 4: attachments-block.tsx**

```tsx
// src/lib/email-templates/client-update/components/attachments-block.tsx
import { Img, Link, Section, Text } from '@react-email/components'
import * as React from 'react'

export interface AttachmentItem {
  id: string
  filename: string
  mimeType: string
  size: number
  url: string
}

export function AttachmentsBlock({ items }: { items: AttachmentItem[] }) {
  if (!items.length) return null
  const images = items.filter((a) => a.mimeType.startsWith('image/'))
  const others = items.filter((a) => !a.mimeType.startsWith('image/'))
  return (
    <Section style={{ margin: '20px 0' }}>
      {images.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {images.map((a) => (
            <Link key={a.id} href={a.url}>
              <Img src={a.url} alt={a.filename} width={280} style={{ borderRadius: '6px', border: '1px solid #e6ebf1' }} />
            </Link>
          ))}
        </div>
      )}
      {others.map((a) => (
        <div key={a.id} style={{ margin: '6px 0' }}>
          <Text style={{ margin: 0, fontSize: '13px' }}>
            📎 <Link href={a.url} style={{ color: '#0EA5E9' }}>{a.filename}</Link>
            <span style={{ color: '#9aa6b2' }}> ({(a.size / 1024).toFixed(0)} KB)</span>
          </Text>
        </div>
      ))}
    </Section>
  )
}
```

- [ ] **Step 5: Verify tsc**

```bash
npx tsc --noEmit
```

- [ ] **Step 6: Commit**

```bash
git add src/lib/email-templates/client-update/components
git commit -m "feat(email): client-update template subcomponents"
```

### Task 5.4: Main `client-update.tsx` template

**Files:**
- Create: `src/lib/email-templates/client-update/client-update.tsx`

- [ ] **Step 1: Implement the main template**

```tsx
// src/lib/email-templates/client-update/client-update.tsx
import { Text } from '@react-email/components'
import * as React from 'react'
import { ClientUpdateBaseLayout } from './base-layout'
import { SectionHeader } from './components/section-header'
import { TaskList, type TaskListEntry } from './components/task-list'
import { LinksBlock } from './components/links-block'
import { AttachmentsBlock, type AttachmentItem } from './components/attachments-block'

export interface ClientUpdateEmailProps {
  agencyName: string
  agencyLogoUrl?: string | null
  agencyPrimaryColor?: string
  clientName: string
  subject: string
  bodyHtml: string                                    // pre-rendered markdown body
  completedEntries: TaskListEntry[]                   // each with statementHtml
  ongoingEntries: TaskListEntry[]
  issueEntries: TaskListEntry[]
  links: { label: string; url: string }[]
  inlineAttachments: AttachmentItem[]
  reporterName: string
}

export function ClientUpdateEmail(props: ClientUpdateEmailProps) {
  const {
    agencyName, agencyLogoUrl, agencyPrimaryColor = '#0EA5E9',
    clientName, subject, bodyHtml,
    completedEntries, ongoingEntries, issueEntries,
    links, inlineAttachments, reporterName,
  } = props
  return (
    <ClientUpdateBaseLayout
      previewText={subject}
      agencyName={agencyName}
      agencyLogoUrl={agencyLogoUrl}
      agencyPrimaryColor={agencyPrimaryColor}
    >
      <Text style={{ fontSize: '15px', color: '#1f2a37', margin: '0 0 12px 0' }}>
        Hi {clientName},
      </Text>
      <div
        style={{ fontSize: '14px', color: '#374151', lineHeight: '1.6' }}
        dangerouslySetInnerHTML={{ __html: bodyHtml }}
      />

      {completedEntries.length > 0 && (
        <>
          <SectionHeader icon="✅" label="Completed" />
          <TaskList entries={completedEntries} mode="completed" />
        </>
      )}
      {ongoingEntries.length > 0 && (
        <>
          <SectionHeader icon="🔧" label="In Progress" />
          <TaskList entries={ongoingEntries} mode="ongoing" />
        </>
      )}
      {issueEntries.length > 0 && (
        <>
          <SectionHeader icon="⚠️" label="Issues" />
          <TaskList entries={issueEntries} mode="issue" />
        </>
      )}

      <LinksBlock links={links} color={agencyPrimaryColor} />
      <AttachmentsBlock items={inlineAttachments} />

      <Text style={{ fontSize: '14px', color: '#374151', marginTop: '24px' }}>
        Best,<br />
        {reporterName}
      </Text>
    </ClientUpdateBaseLayout>
  )
}
```

- [ ] **Step 2: Verify tsc**

```bash
npx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add src/lib/email-templates/client-update/client-update.tsx
git commit -m "feat(email): main client-update template"
```

### Task 5.5: Server-side preview render endpoint

**Files:**
- Create: `src/app/api/agents/client-updates/preview/route.ts`

- [ ] **Step 1: Implement the route**

```ts
// src/app/api/agents/client-updates/preview/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { render } from '@react-email/components'
import * as React from 'react'
import { renderMarkdownToHtml } from '@/lib/markdown'
import { ClientUpdateEmail } from '@/lib/email-templates/client-update/client-update'
import { requireProjectMembership } from '@/lib/agents/auth'
import prisma from '@/lib/prisma'
import { z } from 'zod'

const InputSchema = z.object({
  projectId: z.string(),
  subject: z.string(),
  bodyMarkdown: z.string(),
  links: z.array(z.object({ label: z.string(), url: z.string() })),
  inlineAttachmentIds: z.array(z.string()),
  taskBreakdown: z.array(z.object({
    taskId: z.string(),
    taskTitle: z.string(),
    category: z.enum(['completed', 'ongoing', 'issue']),
    columnName: z.string().nullable(),
    subtasksDone: z.number(),
    subtasksTotal: z.number(),
    completedSubtaskTitles: z.array(z.string()),
    statementHtml: z.string().optional(),
    issueLine: z.string().optional(),
  })),
})

export async function POST(req: NextRequest) {
  const body = await req.json()
  const parsed = InputSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }
  const ctx = await requireProjectMembership(parsed.data.projectId)
  const attachments = await prisma.attachment.findMany({
    where: { id: { in: parsed.data.inlineAttachmentIds } },
    select: { id: true, originalName: true, mimeType: true, size: true, url: true },
  })

  const bodyHtml = renderMarkdownToHtml(parsed.data.bodyMarkdown)
  const completed = parsed.data.taskBreakdown.filter((t) => t.category === 'completed')
  const ongoing = parsed.data.taskBreakdown.filter((t) => t.category === 'ongoing')
  const issues = parsed.data.taskBreakdown.filter((t) => t.category === 'issue')

  const html = await render(
    React.createElement(ClientUpdateEmail, {
      agencyName: process.env.AGENCY_NAME ?? 'Magnet Marketing',
      agencyLogoUrl: process.env.AGENCY_LOGO_URL ?? null,
      agencyPrimaryColor: process.env.AGENCY_PRIMARY_COLOR ?? '#0EA5E9',
      clientName: ctx.client.name,
      subject: parsed.data.subject,
      bodyHtml,
      completedEntries: completed.map((t) => ({
        taskTitle: t.taskTitle, statementHtml: t.statementHtml,
      })),
      ongoingEntries: ongoing.map((t) => ({
        taskTitle: t.taskTitle, subtasksDone: t.subtasksDone,
        subtasksTotal: t.subtasksTotal, completedSubtaskTitles: t.completedSubtaskTitles,
      })),
      issueEntries: issues.map((t) => ({ taskTitle: t.taskTitle, issueLine: t.issueLine })),
      links: parsed.data.links,
      inlineAttachments: attachments.map((a) => ({
        id: a.id, filename: a.originalName, mimeType: a.mimeType, size: a.size, url: a.url ?? '',
      })),
      reporterName: 'Your Magnet Marketing Team',
    })
  )

  return NextResponse.json({ html })
}
```

- [ ] **Step 2: Verify tsc**

```bash
npx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add src/app/api/agents/client-updates
git commit -m "feat(email): server-side preview render endpoint"
```

---

## Phase 6: Send mechanics

### Task 6.1: Extend Gmail send to support attachments

**Files:**
- Modify: `src/lib/gmail.ts`
- Modify: `src/lib/email.ts`

- [ ] **Step 1: Read current `gmail.ts` to understand the message-build path**

```bash
cat src/lib/gmail.ts | head -120
```
Note where the MIME message is built. Identify where to insert multipart/mixed handling.

- [ ] **Step 2: Add an optional `attachments` field to `SendEmailOptions` in `email.ts`**

```ts
// src/lib/email.ts (extend existing)
export interface SendEmailAttachment {
  filename: string
  mimeType: string
  bytes: Buffer  // or Uint8Array
}

export interface SendEmailOptions {
  to: string | string[]
  cc?: string[]
  subject: string
  react: React.ReactElement
  text?: string
  attachments?: SendEmailAttachment[]
  replyTo?: string
}
```

- [ ] **Step 3: In `gmail.ts`, update `sendEmailViaGmail` to accept attachments and build a `multipart/mixed` message when present**

(Specific code depends on existing implementation. Pattern: when no attachments, keep current path; when attachments, wrap the HTML/text body and each attachment as separate parts inside `multipart/mixed`.)

- [ ] **Step 4: Hand-test with a simple unit-test or manual run**

Create a temporary script `scripts/test-attachment-email.ts` (gitignored or one-off) that calls `sendEmail` with a small Buffer attachment to your own inbox.

- [ ] **Step 5: Verify tsc**

```bash
npx tsc --noEmit
```

- [ ] **Step 6: Commit**

```bash
git add src/lib/gmail.ts src/lib/email.ts
git commit -m "feat(email): support file attachments in Gmail send"
```

### Task 6.2: `sendClientUpdate` server action

**Files:**
- Create: `src/actions/agents/project-invocation.ts`

- [ ] **Step 1: Implement the action**

```ts
// src/actions/agents/project-invocation.ts
'use server'

import prisma from '@/lib/prisma'
import { requireProjectMembership } from '@/lib/agents/auth'
import { composeClientUpdate } from '@/lib/agents/client-updates/composer'
import { renderMarkdownToHtml, renderMarkdownToPlainText } from '@/lib/markdown'
import { sendEmail } from '@/lib/email'
import { ClientUpdateEmail } from '@/lib/email-templates/client-update/client-update'
import * as React from 'react'
import { revalidatePath } from 'next/cache'
import type { DraftPayload, AttachmentRef } from '@/lib/agents/client-updates/types'

const AGENCY_NAME = process.env.AGENCY_NAME ?? 'Magnet Marketing'
const AGENCY_LOGO_URL = process.env.AGENCY_LOGO_URL ?? null
const AGENCY_PRIMARY_COLOR = process.env.AGENCY_PRIMARY_COLOR ?? '#0EA5E9'
const AGENCY_REPLY_TO = process.env.AGENCY_REPLY_TO ?? undefined
const IDEMPOTENCY_WINDOW_MS = 30_000
const MAX_GMAIL_ATTACH_BYTES = 25 * 1024 * 1024

export async function draftClientUpdate(
  projectId: string,
  scope?: { since?: Date | null }
): Promise<DraftPayload> {
  const ctx = await requireProjectMembership(projectId)
  return composeClientUpdate({
    clientId: ctx.client.id,
    projectId,
    origin: ctx.origin,
    triggeredById: ctx.userId,
    scope,
  })
}

export interface SendClientUpdateInput {
  projectId: string
  subject: string
  bodyMarkdown: string
  links: { label: string; url: string }[]
  attachmentRefs: AttachmentRef[]
  ccEmails: string[]
  taskBreakdown: Array<{
    taskId: string | null
    taskTitle: string
    category: 'completed' | 'ongoing' | 'issue'
    columnName: string | null
    subtasksDone: number
    subtasksTotal: number
    completedSubtaskTitles: string[]
    statementHtml?: string
    issueLine?: string
  }>
  scopeSince: Date | null
  skillsUsed: string[]
}

export async function sendClientUpdate(input: SendClientUpdateInput) {
  const ctx = await requireProjectMembership(input.projectId)
  const { client, userId, project } = ctx

  if (!client.contactEmail) {
    throw new Error('Client has no contact email — set it in client settings.')
  }
  if (!input.subject.trim() || !input.bodyMarkdown.trim()) {
    throw new Error('Subject and body are required.')
  }
  if (input.taskBreakdown.length === 0) {
    throw new Error('At least one task must be included.')
  }

  // Idempotency: very recent send for this project? return existing.
  const recent = await prisma.clientUpdate.findFirst({
    where: { projectId: input.projectId, status: 'SENT' },
    orderBy: { sentAt: 'desc' },
  })
  if (recent && recent.sentAt && Date.now() - recent.sentAt.getTime() < IDEMPOTENCY_WINDOW_MS) {
    return { id: recent.id, idempotent: true as const }
  }

  // Resolve attachments
  const ids = input.attachmentRefs.map((r) => r.attachmentId)
  const attachments = await prisma.attachment.findMany({ where: { id: { in: ids } } })
  const fileRefs = input.attachmentRefs.filter((r) => r.mode === 'file')
  const fileAttachments = await Promise.all(
    fileRefs.map(async (ref) => {
      const a = attachments.find((x) => x.id === ref.attachmentId)
      if (!a) return null
      const bytes = await fetchAttachmentBytes(a)
      if (!bytes) return null
      return { filename: a.originalName, mimeType: a.mimeType, bytes }
    })
  )
  const validFileAttachments = fileAttachments.filter((x): x is NonNullable<typeof x> => x !== null)
  const totalFileSize = validFileAttachments.reduce((s, a) => s + a.bytes.length, 0)
  if (totalFileSize > MAX_GMAIL_ATTACH_BYTES) {
    throw new Error(`Attached files exceed 25MB Gmail limit (${(totalFileSize / 1024 / 1024).toFixed(1)}MB)`)
  }

  // Inline attachments (rendered as <img> / link in email body) — pass as items
  const inlineRefIds = new Set(input.attachmentRefs.filter((r) => r.mode === 'inline').map((r) => r.attachmentId))
  const inlineAttachments = attachments
    .filter((a) => inlineRefIds.has(a.id))
    .map((a) => ({ id: a.id, filename: a.originalName, mimeType: a.mimeType, size: a.size, url: a.url ?? '' }))

  // Render
  const bodyHtml = renderMarkdownToHtml(input.bodyMarkdown)
  const triggeredBy = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } })
  const reactEl = React.createElement(ClientUpdateEmail, {
    agencyName: AGENCY_NAME,
    agencyLogoUrl: AGENCY_LOGO_URL,
    agencyPrimaryColor: AGENCY_PRIMARY_COLOR,
    clientName: client.name,
    subject: input.subject,
    bodyHtml,
    completedEntries: input.taskBreakdown.filter((t) => t.category === 'completed').map((t) => ({
      taskTitle: t.taskTitle, statementHtml: t.statementHtml,
    })),
    ongoingEntries: input.taskBreakdown.filter((t) => t.category === 'ongoing').map((t) => ({
      taskTitle: t.taskTitle, subtasksDone: t.subtasksDone,
      subtasksTotal: t.subtasksTotal, completedSubtaskTitles: t.completedSubtaskTitles,
    })),
    issueEntries: input.taskBreakdown.filter((t) => t.category === 'issue').map((t) => ({
      taskTitle: t.taskTitle, issueLine: t.issueLine,
    })),
    links: input.links,
    inlineAttachments,
    reporterName: triggeredBy?.name ?? 'Your Magnet Marketing Team',
  })

  // Pre-render HTML for snapshot (also used to drive the actual Gmail body)
  const { render } = await import('@react-email/components')
  const finalHtml = await render(reactEl)
  const finalText = renderMarkdownToPlainText(input.bodyMarkdown)

  try {
    const sent = await sendEmail({
      to: client.contactEmail,
      cc: input.ccEmails,
      subject: input.subject,
      react: reactEl,
      text: finalText,
      attachments: validFileAttachments,
      replyTo: AGENCY_REPLY_TO,
    })
    if (!sent.success) {
      throw new Error(sent.error ?? 'Unknown send error')
    }

    const created = await prisma.clientUpdate.create({
      data: {
        clientId: client.id,
        projectId: input.projectId,
        triggeredById: userId,
        channel: 'EMAIL',
        recipientEmail: client.contactEmail,
        ccEmails: input.ccEmails,
        subject: input.subject,
        bodyMarkdown: input.bodyMarkdown,
        bodyHtml: finalHtml,
        links: input.links as unknown as object,
        attachmentRefs: input.attachmentRefs as unknown as object,
        skillsUsed: input.skillsUsed,
        scopeSince: input.scopeSince,
        status: 'SENT',
        sentAt: new Date(),
        taskLinks: {
          create: input.taskBreakdown.map((t) => ({
            taskId: t.taskId,
            taskTitle: t.taskTitle,
            category: t.category,
            columnName: t.columnName,
            subtasksDone: t.subtasksDone,
            subtasksTotal: t.subtasksTotal,
            completedSubtaskTitles: t.completedSubtaskTitles,
          })),
        },
      },
    })

    await prisma.activityLog.create({
      data: {
        projectId: input.projectId,
        userId,
        type: 'CLIENT_UPDATE_SENT',
        message: `Sent client update to ${client.contactEmail} covering ${input.taskBreakdown.length} task(s)`,
        metadata: { clientUpdateId: created.id } as object,
      },
    }).catch(() => { /* best-effort; activity log shape may differ */ })

    revalidatePath(`/projects/${input.projectId}`)
    return { id: created.id, idempotent: false as const }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err)
    await prisma.clientUpdate.create({
      data: {
        clientId: client.id,
        projectId: input.projectId,
        triggeredById: userId,
        channel: 'EMAIL',
        recipientEmail: client.contactEmail,
        ccEmails: input.ccEmails,
        subject: input.subject,
        bodyMarkdown: input.bodyMarkdown,
        bodyHtml: '',
        links: input.links as unknown as object,
        attachmentRefs: input.attachmentRefs as unknown as object,
        skillsUsed: input.skillsUsed,
        scopeSince: input.scopeSince,
        status: 'FAILED',
        errorMessage,
      },
    })
    throw new Error(errorMessage)
  }
}

async function fetchAttachmentBytes(a: { url: string | null; storageType: string | null; }): Promise<Buffer | null> {
  if (!a.url) return null
  try {
    const res = await fetch(a.url)
    if (!res.ok) return null
    const ab = await res.arrayBuffer()
    return Buffer.from(ab)
  } catch {
    return null
  }
}
```

- [ ] **Step 2: Verify tsc**

```bash
npx tsc --noEmit
```

Note: the `ActivityLog` write is `.catch()`-guarded because the schema's `type` enum and field shape may differ from what's assumed; this lets the action succeed even if log write needs adjustment. Confirm and refine the `type` value in a follow-up if needed.

- [ ] **Step 3: Commit**

```bash
git add src/actions/agents/project-invocation.ts
git commit -m "feat(client-updates): draftClientUpdate + sendClientUpdate actions

Member-invocable, gated by requireProjectMembership. Composes via
the deterministic pipeline, sends via Gmail with attachments,
persists ClientUpdate + ClientUpdateTask snapshot rows. Soft 30s
idempotency on re-sends."
```

---

## Phase 7: Project AI tab supporting actions

### Task 7.1: Data fetchers in `project-invocation.ts`

**Files:**
- Modify: `src/actions/agents/project-invocation.ts`

- [ ] **Step 1: Add the read actions**

Append to `project-invocation.ts`:

```ts
export async function getProjectAiTabData(projectId: string) {
  const ctx = await requireProjectMembership(projectId)
  const { client, project } = ctx

  const [agents, skills, lastUpdate, recentUpdates] = await Promise.all([
    prisma.agent.findMany({
      where: { clientId: client.id },
      orderBy: [{ isBuiltIn: 'desc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, role: true, model: true, provider: true, isBuiltIn: true },
    }),
    prisma.skill.findMany({
      where: {
        enabled: true,
        // exclude the pattern-skill family — those are composer building blocks
        NOT: { name: { startsWith: 'client-update-' } },
      },
      orderBy: { displayName: 'asc' },
      select: { id: true, name: true, displayName: true, description: true, skillType: true },
    }),
    prisma.clientUpdate.findFirst({
      where: { projectId, status: 'SENT' },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true, taskLinks: { select: { id: true } } },
    }),
    prisma.clientUpdate.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: {
        triggeredBy: { select: { name: true, image: true } },
        taskLinks: { select: { category: true } },
      },
    }),
  ])

  return {
    client: {
      id: client.id, name: client.name, contactEmail: client.contactEmail, ccEmails: client.ccEmails,
    },
    canSendUpdate: !!client.contactEmail,
    lastUpdate: lastUpdate ? { sentAt: lastUpdate.sentAt, taskCount: lastUpdate.taskLinks.length } : null,
    agents,
    skills,
    recentUpdates,
  }
}

export async function getProjectUsageStats(projectId: string) {
  const ctx = await requireProjectMembership(projectId)
  const { client } = ctx
  const monthStart = new Date()
  monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0)

  const [msgAgg, runAgg] = await Promise.all([
    prisma.agentMessage.aggregate({
      where: {
        origin: 'PROJECT_TAB',
        conversation: { clientId: client.id },
        createdAt: { gte: monthStart },
      },
      _sum: { inputTokens: true, outputTokens: true, costCents: true },
    }),
    prisma.skillRun.aggregate({
      where: { origin: 'PROJECT_TAB', clientId: client.id, queuedAt: { gte: monthStart } },
      _sum: { tokensUsed: true, costCents: true },
    }),
  ])

  const tokens = (msgAgg._sum.inputTokens ?? 0) + (msgAgg._sum.outputTokens ?? 0) + (runAgg._sum.tokensUsed ?? 0)
  const costCents = (msgAgg._sum.costCents ?? 0) + (runAgg._sum.costCents ?? 0)
  return { tokens, costCents, monthStart }
}

export async function listProjectConversations(projectId: string) {
  const ctx = await requireProjectMembership(projectId)
  // Conversations on this client where ANY message has origin = PROJECT_TAB
  const conversations = await prisma.agentConversation.findMany({
    where: {
      clientId: ctx.client.id,
      messages: { some: { origin: 'PROJECT_TAB' } },
    },
    orderBy: { updatedAt: 'desc' },
    take: 10,
    include: { agent: { select: { name: true } } },
  })
  return conversations
}
```

- [ ] **Step 2: Verify tsc**

```bash
npx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add src/actions/agents/project-invocation.ts
git commit -m "feat(client-updates): project AI tab data fetchers"
```

---

## Phase 8: Project AI tab UI (continued — see plan part 2)

> **Note:** Phase 8 onward (UI components, draft modal, header CTA, chat tool, floating panel, manual E2E verification) is documented in the second half of this plan. Each subsequent task follows the same pattern: explicit file paths, write the component, manually verify in browser (light + dark), commit. See plan continuation tasks 8.1 through 13.2 below.

### Task 8.1: Add "AI" tab to `project-page-tabs.tsx`

**Files:**
- Modify: `src/components/project/project-page-tabs.tsx`

- [ ] **Step 1: Add "ai" to the `Tab` type union**

Change `type Tab = "boards" | "clientDetails" | "checklist" | "credentials" | "contentGmb" | "activity";` to include `"ai"`.

- [ ] **Step 2: Add the new tab definition to the tab array**

```tsx
{ id: "ai", label: "AI", Icon: Sparkles },
```
Position: between `activity` and the end (after Activity tab). Import `Sparkles` from `lucide-react`.

- [ ] **Step 3: Add the content render branch**

```tsx
{tab === "ai" && (
  <ProjectAiTab projectId={projectId} canManage={canManage} />
)}
```
Import `ProjectAiTab` from `@/components/project/project-ai-tab/ProjectAiTab` (created in next task — for now, stub with `<div>AI tab placeholder</div>`).

- [ ] **Step 4: Verify in browser by visiting a project page; tab appears, click switches view, no errors**

```bash
npm run dev
# Open http://localhost:3000/projects/<some-project-id>, click AI tab
```

- [ ] **Step 5: Commit (placeholder content acceptable for this commit)**

```bash
git add src/components/project/project-page-tabs.tsx
git commit -m "feat(project): add AI tab to project page"
```

### Task 8.2: ProjectAiTab shell component

**Files:**
- Create: `src/components/project/project-ai-tab/ProjectAiTab.tsx`

- [ ] **Step 1: Create the server-component shell that loads tab data**

```tsx
// src/components/project/project-ai-tab/ProjectAiTab.tsx
import { getProjectAiTabData, getProjectUsageStats, listProjectConversations } from '@/actions/agents/project-invocation'
import { SendUpdateCard } from './SendUpdateCard'
import { UsageCard } from './UsageCard'
import { AgentsGrid } from './AgentsGrid'
import { SkillsPanel } from './SkillsPanel'
import { RecentUpdatesPanel } from './RecentUpdatesPanel'
import { RecentConversationsPanel } from './RecentConversationsPanel'

interface Props { projectId: string; canManage: boolean }

export async function ProjectAiTab({ projectId, canManage }: Props) {
  let data, usage, conversations
  try {
    [data, usage, conversations] = await Promise.all([
      getProjectAiTabData(projectId),
      getProjectUsageStats(projectId),
      listProjectConversations(projectId),
    ])
  } catch (err) {
    return (
      <div className="p-8 text-sm text-muted-foreground">
        {err instanceof Error && err.message.includes('No AI client linked')
          ? 'No AI client is linked to this project.'
          : `Failed to load AI workspace: ${(err as Error).message}`}
      </div>
    )
  }
  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">AI Workspace</p>
        <h2 className="text-lg font-semibold">Linked to {data.client.name}</h2>
      </div>
      <SendUpdateCard
        projectId={projectId}
        canSend={data.canSendUpdate}
        clientName={data.client.name}
        contactEmail={data.client.contactEmail}
        lastUpdate={data.lastUpdate}
        canManage={canManage}
      />
      <UsageCard tokens={usage.tokens} costCents={usage.costCents} monthStart={usage.monthStart} />
      <AgentsGrid agents={data.agents} clientId={data.client.id} />
      <SkillsPanel skills={data.skills} clientId={data.client.id} />
      <RecentUpdatesPanel updates={data.recentUpdates} />
      <RecentConversationsPanel conversations={conversations} clientId={data.client.id} />
    </div>
  )
}
```

- [ ] **Step 2: Replace the placeholder import in `project-page-tabs.tsx` with the real component**

- [ ] **Step 3: Verify tsc**

```bash
npx tsc --noEmit
```

- [ ] **Step 4: Commit**

```bash
git add src/components/project/project-ai-tab/ProjectAiTab.tsx src/components/project/project-page-tabs.tsx
git commit -m "feat(project): ProjectAiTab shell with data loading"
```

### Task 8.3 — 8.8: Sub-panel components

For each of the following, create the file with the props and structure shown. These are presentational; no DB calls inside (data is passed in from `ProjectAiTab`). Manual verification: visit project page, AI tab → all panels render in light + dark mode.

- [ ] **Task 8.3:** `SendUpdateCard.tsx` — primary CTA card. Props: `{ projectId, canSend, clientName, contactEmail, lastUpdate, canManage }`. When `canSend === false`, shows the "Add a client contact email" notice with admin-only link `/agents/clients/{...}/settings`. Click "Compose update" → opens `SendUpdateModal` (see Phase 9). Use `bg-primary/12 ring-1 ring-inset ring-primary/20` styling per project conventions.

- [ ] **Task 8.4:** `UsageCard.tsx` — Props: `{ tokens, costCents, monthStart }`. Shows "Project usage this month" + tokens (tabular-nums) + cost in dollars. No deltas in v1 (calc requires last-month data; defer).

- [ ] **Task 8.5:** `AgentsGrid.tsx` — Props: `{ agents, clientId }`. Grid of cards. Built-in (`isBuiltIn: true`) first with sparkles eyebrow. Each card: name + role + model badge + "Open chat →" link to `/agents/clients/{clientId}/agents/{agentId}`.

- [ ] **Task 8.6:** `SkillsPanel.tsx` — Props: `{ skills, clientId }`. List rows. Each: skill displayName + description + "Run" button that opens existing run-skill modal (reuse what exists in `/agents` UI). When run, must pass `origin: 'PROJECT_TAB'` to the underlying action.

- [ ] **Task 8.7:** `RecentUpdatesPanel.tsx` — Props: `{ updates }`. Table-style list, columns: when, scope-summary (`{X✅ Y🔧 Z⚠️}`), who, status. Click row to expand inline showing subject + body preview. Failed sends in rose tint.

- [ ] **Task 8.8:** `RecentConversationsPanel.tsx` — Props: `{ conversations, clientId }`. List rows: agent name + first 80 chars of last message + when. Click → `/agents/clients/{clientId}/conversations/{convId}`. "+ New conversation" button at top → starts a new thread (server action that creates an empty conversation, then redirects).

After each panel:
```bash
npm run dev
# Verify in browser, light + dark mode
git add src/components/project/project-ai-tab/<file>.tsx
git commit -m "feat(project): <panel name>"
```

---

## Phase 9: Draft modal UI

### Task 9.1: SendUpdateModal shell

**Files:**
- Create: `src/components/project/send-update-modal/SendUpdateModal.tsx`

- [ ] **Step 1: Implement modal shell using Dialog from shadcn/ui**

The modal wraps the existing `<Dialog>` primitive. Its props: `{ projectId, open, onOpenChange, initialDraft?: DraftPayload }`. State: subject, bodyMarkdown, links, attachmentRefs, ccEmails, taskBreakdown (with toggleable inclusion). Calls `draftClientUpdate(projectId)` on first open if no `initialDraft`. On Send → calls `sendClientUpdate` with toggled-out tasks filtered.

Use `useState` for the form state, `useTransition` for the send call to show pending state.

- [ ] **Step 2: Verify in browser by triggering from `SendUpdateCard`**

- [ ] **Step 3: Commit**

```bash
git add src/components/project/send-update-modal/SendUpdateModal.tsx
git commit -m "feat(project): SendUpdateModal shell"
```

### Tasks 9.2–9.7: Sub-panels of the modal

Each as a small focused component:
- [ ] **9.2: `RecipientBar.tsx`** — Props: `{ contactEmail, ccEmails, onCcChange, lastUpdate }`. Shows To: read-only, CC pills with add/remove, yellow banner if `lastUpdate.sentAt < 7 days ago`.
- [ ] **9.3: `TasksIncludedPanel.tsx`** — Props: `{ taskBreakdown, onToggle }`. Renders the categorized task tree per the spec layout. Each task row checkbox-toggles inclusion. For ongoing rows with subtasks, each subtask line is also toggleable. "Show planned/skipped" disclosure at bottom.
- [ ] **9.4: `EditableFields.tsx`** — Props: `{ subject, body, onSubjectChange, onBodyChange }`. Subject = input. Body = textarea (markdown — for v1 plain textarea, no rich editor).
- [ ] **9.5: `LinksEditor.tsx`** — Props: `{ links, onChange }`. Repeating row of label+url+remove. "Add link" button.
- [ ] **9.6: `AttachmentsEditor.tsx`** — Props: `{ projectId, taskIds, attachmentRefs, onChange }`. "From task" picker (multi-select dialog showing task attachments), "Upload new" file input (POSTs to existing attachment-upload action). Per-row mode dropdown (Inline / Attach). Live total of file-mode attachment sizes; disable Send button at parent level when > 25MB.
- [ ] **9.7: `LivePreviewPane.tsx`** — Props: `{ projectId, subject, bodyMarkdown, links, taskBreakdown, inlineAttachmentIds }`. Calls `/api/agents/client-updates/preview` (debounced 300ms) and renders the returned HTML in an iframe sandbox.

Each commits separately after manual verification.

### Task 9.8: Wire up Send action

**Files:**
- Modify: `SendUpdateModal.tsx`

- [ ] **Step 1: Implement the Send handler**

On click of `Send`:
1. Validate: subject + body non-empty, at least one task selected, file-attachment total ≤ 25MB.
2. Build the `SendClientUpdateInput` payload — filter taskBreakdown to selected only.
3. Call `sendClientUpdate(input)` inside `useTransition`.
4. On success → toast "Update sent to {contactEmail}", close modal, parent re-fetches data.
5. On error → toast error message; modal stays open.

- [ ] **Step 2: Verify end-to-end with a real project that has a linked client + contactEmail**

- [ ] **Step 3: Commit**

```bash
git add src/components/project/send-update-modal/SendUpdateModal.tsx
git commit -m "feat(project): wire send action to SendUpdateModal"
```

---

## Phase 10: Header CTA

### Task 10.1: Add "Send Client Update" button next to Settings

**Files:**
- Modify: `src/components/project/project-page-tabs.tsx`

- [ ] **Step 1: Add a new button next to the Settings link** (only visible when `canSend` is true — pass via prop from server page)
- [ ] **Step 2: Click opens `SendUpdateModal`** (controlled via local state in this client component)
- [ ] **Step 3: Verify and commit**

```bash
git commit -m "feat(project): header Send Client Update button"
```

---

## Phase 11: Chat tool integration

### Task 11.1: `draft_client_update` tool implementation

**Files:**
- Create: `src/lib/agents/tools/client-update-tool.ts`

- [ ] **Step 1: Implement the tool factory**

```ts
import { z } from 'zod'
import { composeClientUpdate } from '@/lib/agents/client-updates/composer'
import type { Tool } from './types' // adjust to existing tool type

export const draftClientUpdateTool: Tool = {
  name: 'draft_client_update',
  description: 'Compose a project progress update email for the client. Use when the user asks to "send a client update", "weekly progress email", etc. Returns a structured DraftPayload that the UI renders for member review.',
  inputSchema: z.object({
    since: z.string().datetime().optional().describe('ISO date — only include tasks updated since this. Defaults to last sent update.'),
  }),
  async execute({ args, context }) {
    const since = args.since ? new Date(args.since) : undefined
    const result = await composeClientUpdate({
      clientId: context.clientId,
      projectId: context.projectId, // ensure context provides this — see registry update next
      origin: context.origin,
      triggeredById: context.userId,
      scope: { since },
    })
    return { type: 'client_update_draft', payload: result }
  },
}
```

### Task 11.2: Register in tool registry

**Files:**
- Modify: `src/lib/agents/tools/registry.ts`

- [ ] **Step 1: Conditionally include `draftClientUpdateTool`** when the agent's client has a linked project (resolves via `ClientProjectLink`).
- [ ] **Step 2: Ensure tool execution context carries `projectId` and `origin`** — extend the existing context type.

### Task 11.3: ToolCallCard renders the draft result

**Files:**
- Modify: `src/components/agents/ToolCallCard.tsx`

- [ ] **Step 1: When the tool result has `type: 'client_update_draft'`, render an inline button** "📤 Draft ready — Open & review"
- [ ] **Step 2: Click opens `SendUpdateModal`** with `initialDraft={result.payload}` and `projectId` from the conversation's linked project
- [ ] **Step 3: Verify by chatting "draft the SEO update for this week"** in a project's agent chat
- [ ] **Step 4: Commit each step**

---

## Phase 12: Floating Client Assistant on project pages

### Task 12.1: Mount `ClientAssistantPanel` on project layout

**Files:**
- Modify: `src/app/(dashboard)/projects/[projectId]/page.tsx` or a layout file

- [ ] **Step 1: Resolve the linked client for the project**
- [ ] **Step 2: Mount `<ClientAssistantPanel clientId={client.id} mountedFrom="project" />`** alongside the existing `<FloatingChat>`
- [ ] **Step 3: Ensure stacking strategy** so two floating buttons (`FloatingChat` + `ClientAssistantPanel`) don't collide. `FloatingChat` is at `bottom-6 right-6`; place ClientAssistantPanel at `bottom-6 right-24` (or equivalent).
- [ ] **Step 4: Ensure `ClientAssistantPanel` passes `origin: 'PROJECT_TAB'`** when creating new messages from this mount path.
- [ ] **Step 5: Verify in browser; commit**

---

## Phase 13: End-to-end manual verification

### Task 13.1: Happy path E2E

- [ ] **Step 1: Set env vars in `.env.local`**

```
AGENCY_NAME=Magnet Marketing
AGENCY_PRIMARY_COLOR=#0EA5E9
AGENCY_REPLY_TO=test@yourdomain.com
```

- [ ] **Step 2: Pick a project that has a linked Client; set `Client.contactEmail`** to your own email via `/agents/clients/<id>/settings`
- [ ] **Step 3: Seed at least one `client-update-*` skill** via the agents tab (e.g. `client-update-generic` with prompt template that emits a 2-line statement given task title/description)
- [ ] **Step 4: On the project page, click AI tab → Send Client Update CTA**
- [ ] **Step 5: Verify draft modal opens with auto-populated subject, body, task breakdown**
- [ ] **Step 6: Edit subject/body, toggle a task off, click Send**
- [ ] **Step 7: Verify**:
  - Email received in your inbox with the correct rendering (logo, sections, links, inline attachments if any)
  - `ClientUpdate` row created with `status: SENT`
  - `ClientUpdateTask` snapshot rows match the toggled-in tasks
  - `AgentMessage` and `SkillRun` rows from the compose flow have `origin: PROJECT_TAB`
  - Recent updates panel on AI tab shows the new entry
  - Project usage card increments

### Task 13.2: Error & edge cases

- [ ] **Set `client.contactEmail` to an invalid address** → Send should fail, `ClientUpdate.status: FAILED` row exists with `errorMessage`
- [ ] **Send twice within 30 seconds** → second call returns existing row, no duplicate email
- [ ] **Toggle off all tasks then click Send** → validation error in modal, no DB row
- [ ] **Click chat trigger "draft a weekly update"** → tool result renders Open & review button → opens same modal
- [ ] **As a non-member of a project** → AI tab errors gracefully; Send button hidden
- [ ] **Switch theme** → all UI surfaces look correct in both light and dark mode
- [ ] **Final commit**

```bash
git commit --allow-empty -m "test: client update feature E2E manual verification passed"
```

---

## Self-Review Notes

- All tasks include exact file paths and code where applicable.
- Tests are written for pure logic (column-categorizer parser, pattern-selector parser, final-assembly parser, markdown helpers, permission helper). DB-touching code is covered by manual E2E in Phase 13 — consistent with the project's existing testing posture (only `chunker.test.ts` and `crypto.test.ts` exist; no DB mocks).
- Phases 8 and 9 condense per-component sub-task detail because they are repetitive UI work; the pattern is identical (props → render → manually verify → commit). If an executor needs more code per panel, expand inline using the props specified.
- The `ActivityLog` write in `sendClientUpdate` uses a `.catch` guard because the schema's `type` enum may not yet include `CLIENT_UPDATE_SENT`. Resolve in a quick follow-up: either add to the enum or use an existing generic value.
- "Open implementation questions" from the spec are addressed: marked is added in Task 0.1; preview rendering is server-side in Task 5.5; idempotency window 30s is locked in Task 6.2; per-column override deferred to v2; floating assistant stacking documented in Task 12.1; env vars are server-only.
