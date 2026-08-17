# Client Brain — Phase 0.3 (Selective Injection) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Inject only the Brain sections a run needs (default: the 5 Core sections) into Claude Code / automation runs, instead of prepending the whole `aiContext` blob — fixing the "Forum Mentions loads everything" waste.

**Architecture:** A pure `buildClientContextFromBrain(brain, profile)` renders only selected sections; a `buildClientContext(clientAccountId, profile)` async wrapper fetches + falls back to legacy `aiContext` when a client's structured Brain is empty (no regression). `Automation.contextProfile` (JSON `{sections}`) carries per-automation selection; `SkillRun.automationId` lets a run resolve its automation's profile. The sidecar reads the run's `clientAccount.brain` (already loaded) + profile instead of `clientAccount.aiContext`.

**Tech Stack:** Next.js 16 / TypeScript, Prisma 7 + PostgreSQL, Jest.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-15-client-brain-design.md` (§4.4 context profiles, §6 injection, §9 phase 0.3).
- Migrations are additive + nullable → safe on the shared VPS DB. Apply non-interactively: `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` → write into a timestamped folder after `20260816010000_client_brain_column` → `npx prisma migrate deploy` → `npx prisma generate` (`migrate dev` needs a TTY and fails here).
- **No regression:** clients whose structured `brain` is empty but who have a legacy `aiContext` must still get that `aiContext` injected. The sidecar keeps the `# Client context\n\n…\n\n---\n\n` wrapper exactly as today.
- RAG / `useRag` is **out of scope** (Tier 2 / Phase 0.4 isn't built). Profiles carry `sections` only.
- Agent-chat `prompt-builder.ts` changes are **out of scope** — `buildClientContext` is provided for that later follow-up but not wired into chat here.
- Path alias `@/*` → `src/*`. Commit trailer exactly: `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`.

---

### Task 1: Schema — `Automation.contextProfile` + `SkillRun.automationId`

**Files:**
- Modify: `prisma/schema.prisma` (models `Automation`, `SkillRun`)
- Migration: `prisma/migrations/<timestamp>_automation_context_profile/migration.sql`

**Interfaces:**
- Produces: `Automation.contextProfile: Json | null`; `SkillRun.automationId: string | null` + relation `SkillRun.automation`; inverse `Automation.skillRuns`.

- [ ] **Step 1: Edit `Automation`**

In `model Automation`, add (near `input Json?`):

```prisma
  // Per-automation Brain injection selection: { "sections": string[] }.
  // Null = default (Core sections only). See buildClientContextFromBrain.
  contextProfile Json?
```

And add the inverse relation among its relation fields:

```prisma
  skillRuns SkillRun[]
```

- [ ] **Step 2: Edit `SkillRun`**

In `model SkillRun`, after `agentId String?` / its relation, add:

```prisma
  automationId String?
  automation   Automation? @relation(fields: [automationId], references: [id], onDelete: SetNull)
```

And add an index near the other `@@index` lines of `SkillRun`:

```prisma
  @@index([automationId])
```

- [ ] **Step 3: Generate the migration SQL**

Run: `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`
Expected (order may vary):

```sql
-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "contextProfile" JSONB;
-- AlterTable
ALTER TABLE "SkillRun" ADD COLUMN     "automationId" TEXT;
-- CreateIndex
CREATE INDEX "SkillRun_automationId_idx" ON "SkillRun"("automationId");
-- AddForeignKey
ALTER TABLE "SkillRun" ADD CONSTRAINT "SkillRun_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
```

- [ ] **Step 4: Write the migration file + apply**

Create `prisma/migrations/<YYYYMMDDHHMMSS>_automation_context_profile/migration.sql` (timestamp after `20260816010000`) with exactly the Step 3 SQL, then:
Run: `npx prisma migrate deploy && npx prisma generate && npx tsc --noEmit`
Expected: migration applies; client regenerates; `tsc` PASS.

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(agents): Automation.contextProfile + SkillRun.automationId

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: `renderBrainSections` + `CORE_SECTION_KEYS`

**Files:**
- Modify: `src/lib/clients/brain.ts`
- Test: `src/lib/clients/__tests__/brain.test.ts` (extend)

**Interfaces:**
- Consumes: `BRAIN_SECTIONS`, `ClientBrain`, the file-private `sectionValue` (Task exists in Phase 0.1).
- Produces:
  - `CORE_SECTION_KEYS: string[]` — the 5 core keys, derived from `BRAIN_SECTIONS`.
  - `renderBrainSections(brain: ClientBrain, sectionKeys: string[]): string` — renders only the named sections (in `BRAIN_SECTIONS` order), skipping empties; **excludes `legacy`**; `""` when nothing selected has content.

- [ ] **Step 1: Add the failing tests** (append to `brain.test.ts`)

```ts
import { renderBrainSections, CORE_SECTION_KEYS } from '../brain'

describe('CORE_SECTION_KEYS', () => {
  it('is the 5 core keys', () => {
    expect(CORE_SECTION_KEYS).toEqual(['businessSnapshot', 'voiceTone', 'services', 'audience', 'dosDonts'])
  })
})

describe('renderBrainSections', () => {
  const brain = {
    version: 1 as const,
    core: { voiceTone: 'Warm', audience: 'Homeowners' },
    extended: { competitors: 'RoolPlumb' },
    legacy: 'leftover junk',
  }
  it('renders only the requested sections, in canonical order, skipping empties', () => {
    const md = renderBrainSections(brain, ['audience', 'voiceTone', 'services'])
    // canonical order: voiceTone before audience; services empty -> skipped
    expect(md).toBe('## Voice & tone\n\nWarm\n\n## Audience\n\nHomeowners')
  })
  it('never includes legacy even if requested keys are empty', () => {
    expect(renderBrainSections(brain, ['services'])).toBe('')
  })
  it('can render an extended section', () => {
    expect(renderBrainSections(brain, ['competitors'])).toBe('## Competitors\n\nRoolPlumb')
  })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx jest src/lib/clients/__tests__/brain.test.ts`
Expected: FAIL — `renderBrainSections` / `CORE_SECTION_KEYS` not exported.

- [ ] **Step 3: Implement in `brain.ts`** (after `renderBrainToMarkdown`)

```ts
export const CORE_SECTION_KEYS = BRAIN_SECTIONS.filter((s) => s.group === 'core').map((s) => s.key)

export function renderBrainSections(brain: ClientBrain, sectionKeys: string[]): string {
  const want = new Set(sectionKeys)
  const parts: string[] = []
  for (const s of BRAIN_SECTIONS) {
    if (!want.has(s.key)) continue
    const v = sectionValue(brain, s.group, s.key)
    if (v) parts.push(`## ${s.label}\n\n${v}`)
  }
  return parts.join('\n\n').trim()
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx jest src/lib/clients/__tests__/brain.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/clients/brain.ts src/lib/clients/__tests__/brain.test.ts
git commit -m "feat(clients): renderBrainSections + CORE_SECTION_KEYS

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: `buildClientContextFromBrain` + `buildClientContext`

**Files:**
- Create: `src/lib/clients/brain-context.ts`
- Test: `src/lib/clients/__tests__/brain-context.test.ts`

**Interfaces:**
- Consumes: `clientBrainSchema`, `renderBrainSections`, `CORE_SECTION_KEYS` (Task 2); `prisma`.
- Produces:
  - `interface ContextProfile { sections?: string[] }`
  - `resolveSections(profile?: ContextProfile | null): string[]` — `profile.sections` if non-empty, else `CORE_SECTION_KEYS`.
  - `buildClientContextFromBrain(brainJson: unknown, profile?: ContextProfile | null): string` — pure; `""` when `brainJson` is null/invalid/empty-after-selection.
  - `buildClientContext(clientAccountId: string, profile?: ContextProfile | null): Promise<string>` — fetch `brain` + `aiContext`; return selected-brain render, else fall back to trimmed `aiContext`, else `""`.

- [ ] **Step 1: Write the failing tests**

```ts
const findUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: { clientAccount: { findUnique: (...a: unknown[]) => findUnique(...a) } } }))

import { buildClientContextFromBrain, buildClientContext, resolveSections } from '../brain-context'

const brain = { version: 1, core: { businessSnapshot: 'Plumber', voiceTone: 'Warm' }, extended: { competitors: 'X' } }

beforeEach(() => jest.clearAllMocks())

describe('resolveSections', () => {
  it('defaults to core keys', () => {
    expect(resolveSections()).toEqual(['businessSnapshot', 'voiceTone', 'services', 'audience', 'dosDonts'])
  })
  it('uses profile.sections when non-empty', () => {
    expect(resolveSections({ sections: ['competitors'] })).toEqual(['competitors'])
  })
})

describe('buildClientContextFromBrain', () => {
  it('renders core sections by default, not extended', () => {
    const md = buildClientContextFromBrain(brain)
    expect(md).toContain('## Business snapshot')
    expect(md).toContain('## Voice & tone')
    expect(md).not.toContain('## Competitors')
  })
  it('honours a profile selecting an extended section', () => {
    expect(buildClientContextFromBrain(brain, { sections: ['competitors'] })).toContain('## Competitors')
  })
  it('returns empty for null/invalid brain', () => {
    expect(buildClientContextFromBrain(null)).toBe('')
    expect(buildClientContextFromBrain({ nope: true })).toBe('')
  })
})

describe('buildClientContext', () => {
  it('renders selected brain sections when brain has content', async () => {
    findUnique.mockResolvedValue({ brain, aiContext: 'legacy blob' })
    expect(await buildClientContext('c1')).toContain('## Business snapshot')
  })
  it('falls back to legacy aiContext when brain is empty', async () => {
    findUnique.mockResolvedValue({ brain: null, aiContext: 'legacy blob' })
    expect(await buildClientContext('c1')).toBe('legacy blob')
  })
  it('returns empty when neither exists', async () => {
    findUnique.mockResolvedValue({ brain: null, aiContext: null })
    expect(await buildClientContext('c1')).toBe('')
  })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx jest src/lib/clients/__tests__/brain-context.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/clients/brain-context.ts`**

```ts
import prisma from '@/lib/prisma'
import { clientBrainSchema, renderBrainSections, CORE_SECTION_KEYS } from './brain'

export interface ContextProfile {
  sections?: string[]
}

export function resolveSections(profile?: ContextProfile | null): string[] {
  return profile?.sections?.length ? profile.sections : CORE_SECTION_KEYS
}

/** Pure: render the selected Brain sections from a raw JSON value. Empty string
 * when the value is missing, invalid, or has no content in the selected sections. */
export function buildClientContextFromBrain(
  brainJson: unknown,
  profile?: ContextProfile | null,
): string {
  if (!brainJson) return ''
  const parsed = clientBrainSchema.safeParse(brainJson)
  if (!parsed.success) return ''
  return renderBrainSections(parsed.data, resolveSections(profile))
}

/** Fetch a client's context: selected Brain sections, falling back to the legacy
 * aiContext blob when the structured Brain is empty (no regression for clients
 * not yet migrated). Empty string when the client has neither. */
export async function buildClientContext(
  clientAccountId: string,
  profile?: ContextProfile | null,
): Promise<string> {
  const row = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { brain: true, aiContext: true },
  })
  if (!row) return ''
  const fromBrain = buildClientContextFromBrain(row.brain, profile)
  if (fromBrain) return fromBrain
  return (row.aiContext ?? '').trim()
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx jest src/lib/clients/__tests__/brain-context.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/clients/brain-context.ts src/lib/clients/__tests__/brain-context.test.ts
git commit -m "feat(clients): buildClientContext (selective, aiContext fallback)

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Wire the sidecar + run to use selective injection

**Files:**
- Modify: `src/lib/agents/skills/executor.ts` (`SkillRunWithRelations` type ~25-27; `findUniqueOrThrow` include ~44-47)
- Modify: `src/lib/agents/skills/sidecar.ts` (`SkillRunWithRelations` type ~5-7; `executeClaudeCodeSkill` context block ~46-47)
- Modify: `src/lib/automations/scheduler.ts` (`runClientOnce` `skillRun.create` data ~32-44)
- Test: `src/lib/agents/skills/__tests__/sidecar.test.ts` (extend); `src/lib/automations/__tests__/run-automation.test.ts` (extend)

**Interfaces:**
- Consumes: `buildClientContextFromBrain`, `ContextProfile` (Task 3).
- Behavior: `executeClaudeCodeSkill` builds the context from `run.clientAccount?.brain` + `run.automation?.contextProfile`, falling back to `run.clientAccount?.aiContext`. `runClientOnce` stamps `automationId` on the `SkillRun`.

- [ ] **Step 1: Add the failing sidecar tests** (append to `sidecar.test.ts`)

```ts
import { buildClientContextFromBrain as _bccfb } from '@/lib/clients/brain-context'
void _bccfb // ensure the module resolves in this suite

const runWithBrain = {
  id: 'run1',
  clientAccount: {
    aiContext: 'FULL BLOB should not be used',
    brain: { version: 1, core: { voiceTone: 'Warm and local' }, extended: { competitors: 'SECRET' } },
  },
  automation: null,
  skill: { claudeCodeSkillName: 'gbp-post-writer', promptTemplate: 'Write for {{businessName}}' },
} as never

const runWithProfile = {
  id: 'run1',
  clientAccount: { aiContext: null, brain: { version: 1, core: {}, extended: { competitors: 'RoolPlumb' } } },
  automation: { contextProfile: { sections: ['competitors'] } },
  skill: { claudeCodeSkillName: 'gbp-post-writer', promptTemplate: 'Write for {{businessName}}' },
} as never

describe('executeClaudeCodeSkill selective brain injection', () => {
  beforeEach(() => {
    broadcasts.length = 0
    process.env.CLAUDE_SIDECAR_URL = 'https://api.magnetos.io'
    process.env.CLAUDE_SIDECAR_TOKEN = 'tok'
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse([{ type: 'done', runId: 'run1', result: 'ok' }]),
    ) as never
  })

  it('injects only Core brain sections by default, not the full blob or extended', async () => {
    await executeClaudeCodeSkill(runWithBrain, { businessName: 'Acme' })
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)
    expect(body.prompt).toContain('## Voice & tone')
    expect(body.prompt).toContain('Warm and local')
    expect(body.prompt).not.toContain('FULL BLOB')
    expect(body.prompt).not.toContain('SECRET') // extended excluded by default
  })

  it("honours the automation's contextProfile sections", async () => {
    await executeClaudeCodeSkill(runWithProfile, { businessName: 'Acme' })
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)
    expect(body.prompt).toContain('## Competitors')
    expect(body.prompt).toContain('RoolPlumb')
  })
})
```

(The existing `runWithCtx` test — `brain` undefined, `aiContext` set — still asserts the aiContext fallback path; leave it unchanged.)

- [ ] **Step 2: Run to verify the new tests fail**

Run: `npx jest src/lib/agents/skills/__tests__/sidecar.test.ts`
Expected: FAIL — default still injects the whole `aiContext` blob (`FULL BLOB` present), so the new assertions fail.

- [ ] **Step 3: Update the executor include + type**

In `src/lib/agents/skills/executor.ts`, change both the type and the query include to add `automation: true`:

```ts
type SkillRunWithRelations = Prisma.SkillRunGetPayload<{
  include: { skill: true; agent: true; clientAccount: true; automation: true }
}>
```
```ts
  const run: SkillRunWithRelations = await prisma.skillRun.findUniqueOrThrow({
    where: { id: skillRunId },
    include: { skill: true, agent: true, clientAccount: true, automation: true },
  })
```

- [ ] **Step 4: Update the sidecar type + context block**

In `src/lib/agents/skills/sidecar.ts`, extend the type:

```ts
type SkillRunWithRelations = Prisma.SkillRunGetPayload<{
  include: { skill: true; agent: true; clientAccount: true; automation: true }
}>
```

Add the import at the top:

```ts
import { buildClientContextFromBrain, type ContextProfile } from '@/lib/clients/brain-context'
```

Replace the context lines (`const ctx = run.clientAccount?.aiContext?.trim()` and the `prompt` line) with:

```ts
  const profile = (run.automation?.contextProfile ?? null) as ContextProfile | null
  const brainCtx = buildClientContextFromBrain(run.clientAccount?.brain, profile)
  // Fall back to the legacy aiContext blob when the structured Brain is empty.
  const ctx = brainCtx || run.clientAccount?.aiContext?.trim() || ''
  const prompt = ctx ? `# Client context\n\n${ctx}\n\n---\n\n${filled}` : filled
```

- [ ] **Step 5: Stamp `automationId` on the run in `runClientOnce`**

In `src/lib/automations/scheduler.ts`, add `automationId: params.automationId ?? null,` to the `prisma.skillRun.create` `data` object (alongside `clientAccountId`, `skillId`, …).

- [ ] **Step 6: Run the sidecar tests**

Run: `npx jest src/lib/agents/skills/__tests__/sidecar.test.ts`
Expected: PASS (new selective tests + the unchanged aiContext-fallback tests).

- [ ] **Step 7: Assert the run stamps `automationId`** (extend `run-automation.test.ts`)

Add to the existing `'fans out one run per ENROLLED + eligible client only'` test (or a new `it`), asserting the create payload carries the automation id:

```ts
  expect(createRun.mock.calls[0][0].data.automationId).toBe('a1')
```

(The `automation` fixture in that file already has `id: 'a1'`; `runAutomation` passes it through `runClientOnce`.)

- [ ] **Step 8: Full suite + typecheck**

Run: `npx tsc --noEmit && npx jest`
Expected: PASS. No other caller of `executeClaudeCodeSkill`/`executeSkill` breaks (the added include is additive; `automation` is nullable).

- [ ] **Step 9: Commit**

```bash
git add src/lib/agents/skills/executor.ts src/lib/agents/skills/sidecar.ts src/lib/automations/scheduler.ts src/lib/agents/skills/__tests__/sidecar.test.ts src/lib/automations/__tests__/run-automation.test.ts
git commit -m "feat(agents): sidecar injects selective Brain context (default Core-only)

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage (spec §4.4, §6, §9 phase 0.3):**
- `buildClientContext(clientAccountId, profile)` selecting sections, default Core → Task 3. ✔
- Section-filtered renderer → Task 2 `renderBrainSections`. ✔
- Returns usable-or-empty so runs proceed; **refinement:** falls back to legacy `aiContext` when brain empty (no-regression, documented in Global Constraints) → Task 3 + Task 4. ✔
- `Automation.contextProfile` JSON `{sections}`, no `useRag` → Task 1. ✔
- Sidecar repointed off the whole `aiContext` blob → Task 4. ✔
- Automation resolves its profile via `SkillRun.automationId` → Task 1 (schema) + Task 4 (include + stamp). ✔
- Forum Mentions Core-only: **automatic** — its `contextProfile` is null, so `resolveSections` yields Core. No seed needed; asserted by Task 3's default test + Task 4's default-injection test. ✔
- Chat/prompt-builder explicitly out of scope; `buildClientContext` provided for the later follow-up. ✔

**Placeholder scan:** none — every code step has real code; every run step has an exact command + expected result.

**Type consistency:** `ContextProfile` defined in Task 3, consumed in Task 4; `SkillRunWithRelations` include updated identically in executor + sidecar (Task 4); `renderBrainSections`/`CORE_SECTION_KEYS` signatures match across Tasks 2–3; `buildClientContextFromBrain(brainJson, profile)` used consistently.

**Deviation note:** migration via `migrate diff` + `migrate deploy` (non-interactive), consistent with Phases 0.0–0.1.
