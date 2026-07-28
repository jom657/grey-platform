# Per-Client AI Context Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store a per-client AI-context markdown on the canonical `ClientAccount`, edit it via a dedicated modal on the Clients page, and inject it into `CLAUDE_CODE` skill runs so they're brand-aware. Plus rename the sidebar `Analytics` group → `Client Management` and its `Dashboard` item → `Analytics`.

**Architecture:** Additive schema (`ClientAccount.aiContext`, `SkillRun.clientAccountId`, nullable `SkillRun.clientId`). A run is scoped to a `ClientAccount`; `executeClaudeCodeSkill` prepends that account's `aiContext` to the prompt before calling the (unchanged) sidecar. UI: a per-row "AI Context" action opens a markdown modal; the run panel picks a `ClientAccount`.

**Tech Stack:** Next.js 16, React 19, Prisma 7, Jest (ts-jest), shadcn/ui (Dialog), sonner (toast), zod.

**Spec:** [`docs/superpowers/specs/2026-07-27-client-ai-context-design.md`](../specs/2026-07-27-client-ai-context-design.md)

## Global Constraints

- **Builds on branch `feat/claude-code-skill-sidecar`** (has the `CLAUDE_CODE` skill type, `executeClaudeCodeSkill`, `SkillLiveRunPanel`). Work continues on that branch.
- **`ClientAccount.id` is a cuid `String`** — the FK `SkillRun.clientAccountId` is `String?`, never `Int`.
- **Migrations deferred:** edit schema + `npx prisma generate` (no DB write) during dev; the actual `prisma migrate dev` runs once at the **combined deploy** (bundling this + the pending `add_claude_code_skill_type` change), which hits the prod-shared DB — only with the user's explicit go.
- **`aiContext` is hub-only** — NOT synced to the magnet warehouse (like `ClientAccount.notes`). The dedicated update action must not trigger magnet sync.
- **Sidebar rename is labels only** — routes (`/analytics`, `/analytics/clients`) unchanged.
- **Commits:** lowercase `feat(scope):` prefixes + trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. Never push without explicit approval.
- **Jest:** tests under `src/**/__tests__/**/*.test.ts`, `@/` → `src/`.

---

## File Structure

- `prisma/schema.prisma` — Modify: `ClientAccount` (add `aiContext`, `skillRuns` back-rel), `SkillRun` (nullable `clientId`, add `clientAccountId` + relation)
- `src/lib/clients/schema.ts` — Modify: add `aiContext` to `clientAccountPatchSchema`
- `src/actions/clients.ts` — Modify: add `getClientAiContext` + `updateClientAiContext`
- `src/components/analytics/clients/AiContextModal.tsx` — Create: the markdown editor modal
- `src/components/analytics/clients/ClientsAdminView.tsx` — Modify: modal state + `onEditAiContext` handler
- `src/components/analytics/clients/ClientsTable.tsx` — Modify: per-row "AI Context" action button + prop
- `src/actions/agents/skills.ts` — Modify: `runSkill` accepts `clientAccountId`, `clientId` optional
- `src/components/agents/SkillLiveRunPanel.tsx` — Modify: pick a `ClientAccount` (listClientAccounts)
- `src/lib/agents/skills/executor.ts` — Modify: include `clientAccount`, propagate in chain sub-runs
- `src/lib/agents/skills/sidecar.ts` — Modify: prepend `aiContext` to the prompt
- `src/components/shared/sidebar.tsx` — Modify: rename group + Dashboard labels
- `claude-sidecar` repo — Modify: one line in `gbp-post-writer/SKILL.md` (separate repo)
- Tests under `src/**/__tests__/`

---

### Task 1: Schema — aiContext + clientAccount-scoped runs

**Files:**
- Modify: `prisma/schema.prisma` (`ClientAccount` `:162-224`, `SkillRun` `:1408-1434`)

**Interfaces:**
- Produces: `ClientAccount.aiContext: string | null`; `SkillRun.clientAccountId: string | null` + `clientAccount` relation; `SkillRun.clientId` now `string | null`.

- [ ] **Step 1: Add `aiContext` + back-relation to `ClientAccount`** — inside `model ClientAccount`, next to `notes`:

```prisma
  // Free-form per-client AI context (brand voice, tone, rules) injected into
  // Claude Code skill runs. Hub-only — NOT synced to the magnet warehouse.
  aiContext String? @db.Text
```
And add the back-relation (anywhere among its relations, e.g. after `clientServices`):
```prisma
  skillRuns SkillRun[]
```

- [ ] **Step 2: Make `SkillRun.clientId` nullable + add `clientAccount`** — in `model SkillRun`, change the two lines:

```prisma
  clientId       String?
  client         Client?            @relation(fields: [clientId], references: [id], onDelete: Cascade)
```
and add:
```prisma
  clientAccountId String?
  clientAccount   ClientAccount?    @relation(fields: [clientAccountId], references: [id], onDelete: SetNull)
```

- [ ] **Step 3: Regenerate the client (no DB write)**

Run: `npx prisma generate`
Expected: `✔ Generated Prisma Client`.

- [ ] **Step 4: Verify types compile**

Run: `npx tsc --noEmit 2>&1 | head -30`
Expected: exit 0. (If `run.clientId` uses now error as possibly-null anywhere, Tasks 4–5 fix them; at this step only pre-existing code is checked — if a pre-existing file breaks on the nullable `clientId`, note it and it's addressed in Task 5.)

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/generated 2>/dev/null; git add prisma/schema.prisma
git commit -m "feat(clients): schema for per-client aiContext + clientAccount-scoped SkillRun"
```

> Migration is **not** created here — it's applied in the combined deploy (final task).

---

### Task 2: Server actions — get/update aiContext

**Files:**
- Modify: `src/lib/clients/schema.ts` (add field ~`:44`)
- Modify: `src/actions/clients.ts` (append actions)
- Test: `src/actions/__tests__/client-ai-context.test.ts`

**Interfaces:**
- Consumes: `requireAdminOrManager` (already imported in `clients.ts`), `prisma`.
- Produces:
  - `getClientAiContext(id: string): Promise<{ aiContext: string | null }>`
  - `updateClientAiContext(id: string, aiContext: string): Promise<{ ok: true } | { error: string }>`
  - `clientAccountPatchSchema` gains `aiContext`.

- [ ] **Step 1: Add `aiContext` to the patch schema** — in `src/lib/clients/schema.ts`, inside `clientAccountPatchSchema` (after `notes`):

```ts
  // Per-client AI context markdown (hub-only).
  aiContext: optStr(32768),
```

- [ ] **Step 2: Write the failing test** — `src/actions/__tests__/client-ai-context.test.ts`

```ts
const prismaMock = { clientAccount: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/agents/auth', () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }) }))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

import { getClientAiContext, updateClientAiContext } from '@/actions/clients'

describe('client ai context actions', () => {
  beforeEach(() => jest.clearAllMocks())

  it('reads aiContext', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ aiContext: '# Voice' })
    await expect(getClientAiContext('c1')).resolves.toEqual({ aiContext: '# Voice' })
  })

  it('updates aiContext and returns ok', async () => {
    prismaMock.clientAccount.update.mockResolvedValue({ id: 'c1' })
    const res = await updateClientAiContext('c1', '# Brand voice\n- warm')
    expect(res).toEqual({ ok: true })
    expect(prismaMock.clientAccount.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { aiContext: '# Brand voice\n- warm' },
    })
  })

  it('rejects an over-long value', async () => {
    const res = await updateClientAiContext('c1', 'x'.repeat(32769))
    expect('error' in res).toBe(true)
    expect(prismaMock.clientAccount.update).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx jest src/actions/__tests__/client-ai-context.test.ts`
Expected: FAIL — `getClientAiContext`/`updateClientAiContext` not exported.

- [ ] **Step 4: Implement the actions** — append to `src/actions/clients.ts`:

```ts
export async function getClientAiContext(id: string): Promise<{ aiContext: string | null }> {
  await requireAdminOrManager()
  const row = await prisma.clientAccount.findUnique({
    where: { id },
    select: { aiContext: true },
  })
  return { aiContext: row?.aiContext ?? null }
}

export async function updateClientAiContext(
  id: string,
  aiContext: string,
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager()
  if (aiContext.length > 32768) {
    return { error: 'AI context is too long (max 32768 characters).' }
  }
  await prisma.clientAccount.update({ where: { id }, data: { aiContext } })
  revalidatePath('/analytics/clients')
  return { ok: true }
}
```
> `revalidatePath` is already imported in `clients.ts` (used by `updateClientAccount`). This deliberately does NOT call `syncClientAccountToMagnet` — `aiContext` is hub-only.

- [ ] **Step 5: Run test to verify it passes**

Run: `npx jest src/actions/__tests__/client-ai-context.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/lib/clients/schema.ts src/actions/clients.ts src/actions/__tests__/client-ai-context.test.ts
git commit -m "feat(clients): getClientAiContext + updateClientAiContext actions"
```

---

### Task 3: AI Context modal + per-row action

**Files:**
- Create: `src/components/analytics/clients/AiContextModal.tsx`
- Modify: `src/components/analytics/clients/ClientsAdminView.tsx` (state + handler + render modal)
- Modify: `src/components/analytics/clients/ClientsTable.tsx` (new `onEditAiContext` prop + row button)

**Interfaces:**
- Consumes: `getClientAiContext`, `updateClientAiContext` (Task 2); shadcn `Dialog` (`@/components/ui/dialog`); `toast` from `sonner`; `IconBtn` (already in `ClientsTable.tsx`).
- Produces: `<AiContextModal open clientId businessName onOpenChange />`; `ClientsTable` prop `onEditAiContext: (c) => void`.

- [ ] **Step 1: Create `AiContextModal.tsx`**

```tsx
'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { getClientAiContext, updateClientAiContext } from '@/actions/clients'

export function AiContextModal({
  open,
  clientId,
  businessName,
  onOpenChange,
}: {
  open: boolean
  clientId: string | null
  businessName: string
  onOpenChange: (open: boolean) => void
}) {
  const [value, setValue] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open || !clientId) return
    setLoading(true)
    getClientAiContext(clientId)
      .then((r) => setValue(r.aiContext ?? ''))
      .catch(() => setValue(''))
      .finally(() => setLoading(false))
  }, [open, clientId])

  const save = async () => {
    if (!clientId) return
    setSaving(true)
    const res = await updateClientAiContext(clientId, value)
    setSaving(false)
    if ('error' in res) {
      toast.error(res.error)
      return
    }
    toast.success('AI context saved')
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>AI Context — {businessName}</DialogTitle>
          <DialogDescription>
            Brand voice, tone, and rules. Injected into every Claude Code skill run for this client.
          </DialogDescription>
        </DialogHeader>
        <textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={loading}
          rows={16}
          placeholder={'# Brand voice\n- Warm, local, no jargon\n\n## Key facts\n- ...'}
          className="w-full rounded-md border border-border/60 bg-background p-3 font-mono text-sm"
        />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || loading}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
```

- [ ] **Step 2: Add the row action to `ClientsTable.tsx`** — add a prop to the table + row, and a button in the actions cell.

In the `ClientsTable` props type add `onEditAiContext: (c: ClientAccountWithProject) => void` (mirror `onEdit`), thread it to each `<ClientRow ... onEditAiContext={onEditAiContext} />`, and add it to `ClientRow`'s props. Then in the actions `<div className="flex items-center justify-end gap-0.5" onClick={stop}>` (currently ~`:326`), add **before** the Edit button:

```tsx
    <IconBtn title="AI Context" onClick={() => onEditAiContext(c)}>
      <Sparkles className="h-3.5 w-3.5" />
    </IconBtn>
```
Add `Sparkles` to the `lucide-react` import block at the top of the file.

- [ ] **Step 3: Wire the modal in `ClientsAdminView.tsx`** — add state near the existing `sheetOpen` state:

```tsx
  const [aiCtxOpen, setAiCtxOpen] = useState(false)
  const [aiCtxClient, setAiCtxClient] = useState<ClientAccountWithProject | null>(null)
```
Add a handler (mirror `onEdit`):
```tsx
  const onEditAiContext = (c: ClientAccountWithProject) => {
    setAiCtxClient(c)
    setAiCtxOpen(true)
  }
```
Pass `onEditAiContext={onEditAiContext}` to `<ClientsTable .../>`. Import and render the modal (next to `<ClientEditSheet .../>`):
```tsx
      <AiContextModal
        open={aiCtxOpen}
        clientId={aiCtxClient?.id ?? null}
        businessName={aiCtxClient?.businessName ?? ''}
        onOpenChange={setAiCtxOpen}
      />
```
Add the import: `import { AiContextModal } from './AiContextModal'`.

- [ ] **Step 4: Verify types**

Run: `npx tsc --noEmit 2>&1 | head -30`
Expected: exit 0.

- [ ] **Step 5: Manual check (both themes)**

`npm run dev` → `/analytics/clients` → click a row's ✨ AI Context → modal opens, loads existing text, edit + Save → toast + persists (reopen shows saved text). Verify light + dark mode.

- [ ] **Step 6: Commit**

```bash
git add src/components/analytics/clients/AiContextModal.tsx src/components/analytics/clients/ClientsAdminView.tsx src/components/analytics/clients/ClientsTable.tsx
git commit -m "feat(clients): AI Context row action + editor modal"
```

---

### Task 4: Run scoping — pick a ClientAccount

**Files:**
- Modify: `src/actions/agents/skills.ts` (`runSkill` ~`:490-521`)
- Modify: `src/components/agents/SkillLiveRunPanel.tsx`
- Test: `src/actions/agents/__tests__/run-skill-client-account.test.ts`

**Interfaces:**
- Consumes: `listClientAccounts` (`@/actions/clients`).
- Produces: `runSkill({ skillId, clientId?, clientAccountId?, agentId?, conversationId?, input }) → { skillRunId }` (requires at least one of clientId/clientAccountId).

- [ ] **Step 1: Write the failing test** — `src/actions/agents/__tests__/run-skill-client-account.test.ts`

```ts
const prismaMock = { skill: { findUniqueOrThrow: jest.fn() }, skillRun: { create: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/agents/auth', () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }) }))
jest.mock('@/lib/agents/queue', () => ({ skillRunQueue: { add: jest.fn().mockResolvedValue(undefined) } }))

import { runSkill } from '@/actions/agents/skills'

describe('runSkill with clientAccountId', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    prismaMock.skill.findUniqueOrThrow.mockResolvedValue({ id: 's1', name: 'gbp' })
    prismaMock.skillRun.create.mockResolvedValue({ id: 'run1' })
  })

  it('creates a run scoped to a ClientAccount (clientId null)', async () => {
    const res = await runSkill({ skillId: 's1', clientAccountId: 'ca1', input: {} })
    expect(res).toEqual({ skillRunId: 'run1' })
    const data = prismaMock.skillRun.create.mock.calls[0][0].data
    expect(data.clientAccountId).toBe('ca1')
    expect(data.clientId).toBeNull()
  })

  it('rejects when neither clientId nor clientAccountId is given', async () => {
    await expect(runSkill({ skillId: 's1', input: {} } as never)).rejects.toThrow()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/actions/agents/__tests__/run-skill-client-account.test.ts`
Expected: FAIL (runSkill signature/behavior).

- [ ] **Step 3: Update `runSkill`** — replace its signature + create block in `src/actions/agents/skills.ts`:

```ts
export async function runSkill(params: {
  skillId: string
  clientId?: string
  clientAccountId?: string
  agentId?: string
  conversationId?: string
  input: Record<string, unknown>
}) {
  await requireAdminOrManager()
  if (!params.clientId && !params.clientAccountId) {
    throw new Error('runSkill requires clientId or clientAccountId')
  }
  const skill = await prisma.skill.findUniqueOrThrow({ where: { id: params.skillId } })

  const run = await prisma.skillRun.create({
    data: {
      clientId: params.clientId ?? null,
      clientAccountId: params.clientAccountId ?? null,
      agentId: params.agentId ?? null,
      conversationId: params.conversationId ?? null,
      skillId: params.skillId,
      skillName: skill.name,
      input: params.input as import('@prisma/client').Prisma.InputJsonValue,
      status: 'QUEUED',
    },
  })

  try {
    const { skillRunQueue } = await import('@/lib/agents/queue')
    await skillRunQueue.add('execute-skill', { skillRunId: run.id }, { jobId: run.id })
  } catch {
    const { executeSkill } = await import('@/lib/agents/skills/executor')
    executeSkill(run.id).catch((err: Error) => console.error('[skills] sync run failed:', err.message))
  }

  return { skillRunId: run.id }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/actions/agents/__tests__/run-skill-client-account.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Switch `SkillLiveRunPanel` to ClientAccounts** — in `src/components/agents/SkillLiveRunPanel.tsx`, replace the client-loading + run call:

Replace the import `import { getClients } from '@/actions/agents/clients'` with:
```tsx
import { listClientAccounts } from '@/actions/clients'
```
Replace the `useEffect` body:
```tsx
  useEffect(() => {
    listClientAccounts()
      .then((rows) => setClients(rows.map((r) => ({ id: r.id, name: r.businessName }))))
      .catch(() => setClients([]))
  }, [])
```
In `run()`, replace the `runSkill(...)` call:
```tsx
    const res = await runSkill({ skillId, clientAccountId: clientId, input })
```
(The local `clientId` state variable now holds a ClientAccount id; the label already reads "Select a client…".)

- [ ] **Step 6: Verify types + skills suite**

Run: `npx tsc --noEmit 2>&1 | head -20 && npx jest src/actions/agents src/lib/agents/skills 2>&1 | tail -6`
Expected: tsc exit 0; all tests pass.

- [ ] **Step 7: Commit**

```bash
git add src/actions/agents/skills.ts src/components/agents/SkillLiveRunPanel.tsx src/actions/agents/__tests__/run-skill-client-account.test.ts
git commit -m "feat(skills): scope Claude Code runs to a ClientAccount"
```

---

### Task 5: Inject aiContext into the prompt

**Files:**
- Modify: `src/lib/agents/skills/executor.ts` (`:25-27`, `:46`, chain sub-run `:293-303`)
- Modify: `src/lib/agents/skills/sidecar.ts`
- Test: extend `src/lib/agents/skills/__tests__/sidecar.test.ts`

**Interfaces:**
- Consumes: `SkillRun.clientAccount.aiContext` (Task 1).
- Produces: `executeClaudeCodeSkill` prepends a `# Client context` block when `aiContext` is present.

- [ ] **Step 1: Add `clientAccount` to the executor include + type** — in `src/lib/agents/skills/executor.ts`:

Type (`:25-27`):
```ts
type SkillRunWithRelations = Prisma.SkillRunGetPayload<{
  include: { skill: true; agent: true; clientAccount: true }
}>
```
Query (`:46`):
```ts
    include: { skill: true, agent: true, clientAccount: true },
```
Chain sub-run create (`:293-303`) — add alongside `clientId: run.clientId`:
```ts
      clientAccountId: run.clientAccountId,
```

- [ ] **Step 2: Update the failing test** — extend `src/lib/agents/skills/__tests__/sidecar.test.ts`. Change the shared `run` fixture to include a `clientAccount`, and add two cases:

```ts
const runWithCtx = {
  id: 'run1',
  clientAccount: { aiContext: 'Voice: warm and local.' },
  skill: { claudeCodeSkillName: 'gbp-post-writer', promptTemplate: 'Write for {{businessName}}' },
} as never

const runNoCtx = {
  id: 'run1',
  clientAccount: null,
  skill: { claudeCodeSkillName: 'gbp-post-writer', promptTemplate: 'Write for {{businessName}}' },
} as never

describe('executeClaudeCodeSkill client context', () => {
  beforeEach(() => {
    process.env.CLAUDE_SIDECAR_URL = 'https://api.magnetos.io'
    process.env.CLAUDE_SIDECAR_TOKEN = 'tok'
  })

  it('prepends aiContext when present', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse([{ type: 'done', runId: 'run1', result: 'ok' }]),
    ) as never
    await executeClaudeCodeSkill(runWithCtx, { businessName: 'Acme' })
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)
    expect(body.prompt).toContain('# Client context')
    expect(body.prompt).toContain('Voice: warm and local.')
    expect(body.prompt).toContain('Write for Acme')
  })

  it('omits the context block when aiContext is null', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse([{ type: 'done', runId: 'run1', result: 'ok' }]),
    ) as never
    await executeClaudeCodeSkill(runNoCtx, { businessName: 'Acme' })
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)
    expect(body.prompt).toBe('Write for Acme')
  })
})
```
(`sseResponse` already exists in this test file from the sidecar plan.)

- [ ] **Step 3: Run test to verify it fails**

Run: `npx jest src/lib/agents/skills/__tests__/sidecar.test.ts`
Expected: FAIL — prompt has no context block yet.

- [ ] **Step 4: Prepend the context in `sidecar.ts`** — update the local type + the prompt build in `src/lib/agents/skills/sidecar.ts`:

Change the type alias to include `clientAccount`:
```ts
type SkillRunWithRelations = Prisma.SkillRunGetPayload<{
  include: { skill: true; agent: true; clientAccount: true }
}>
```
Replace the `const prompt = fillTemplate(...)` line with:
```ts
  const filled = fillTemplate(skill.promptTemplate, input)
  const ctx = run.clientAccount?.aiContext?.trim()
  const prompt = ctx ? `# Client context\n\n${ctx}\n\n---\n\n${filled}` : filled
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx jest src/lib/agents/skills/__tests__/sidecar.test.ts`
Expected: PASS (all sidecar tests incl. the 2 new).

- [ ] **Step 6: Verify types + full skills suite**

Run: `npx tsc --noEmit 2>&1 | head -20 && npx jest src/lib/agents/skills 2>&1 | tail -6`
Expected: tsc exit 0; all pass.

- [ ] **Step 7: Commit**

```bash
git add src/lib/agents/skills/executor.ts src/lib/agents/skills/sidecar.ts src/lib/agents/skills/__tests__/sidecar.test.ts
git commit -m "feat(skills): inject per-client aiContext into Claude Code runs"
```

---

### Task 6: Sidebar rename

**Files:**
- Modify: `src/components/shared/sidebar.tsx` (`:241`, `:251`, `:355`)

**Interfaces:** none (labels only).

- [ ] **Step 1: Rename the group label** — line ~`:355`, change:
```tsx
<SectionLabel>Analytics</SectionLabel>
```
to:
```tsx
<SectionLabel>Client Management</SectionLabel>
```

- [ ] **Step 2: Rename the Dashboard items to Analytics** — in `analyticsItems`, change both `title: "Dashboard"` occurrences (admin/manager branch ~`:241` and CLIENT branch ~`:251`) to `title: "Analytics"`. Leave `href: "/analytics"` and the `BarChart3` icon unchanged.

- [ ] **Step 3: Verify types**

Run: `npx tsc --noEmit 2>&1 | head -10`
Expected: exit 0.

- [ ] **Step 4: Manual check (both themes)**

`npm run dev` → sidebar shows group **CLIENT MANAGEMENT** with items **Analytics / Clients / Billing**; the collapsed rail matches (driven by the same array). Verify light + dark.

- [ ] **Step 5: Commit**

```bash
git add src/components/shared/sidebar.tsx
git commit -m "design(nav): rename Analytics group to Client Management; Dashboard item to Analytics"
```

---

### Task 7: GBP skill honors client context (sidecar repo)

**Files:**
- Modify: `claude-sidecar/.claude/skills/gbp-post-writer/SKILL.md` (separate repo)

**Interfaces:** none (prompt guidance).

- [ ] **Step 1: Add a client-context line** — in the `## Rules` section of `SKILL.md`, add:

```markdown
- **Client context:** if the prompt includes a "Client context" section, treat it as the source of truth for brand voice, tone, and rules — follow it over any generic defaults.
```

- [ ] **Step 2: Commit + push (sidecar repo)**

```bash
cd ../claude-sidecar
git add .claude/skills/gbp-post-writer/SKILL.md
git commit -m "feat: honor injected Client context in gbp-post-writer"
git push origin main
```

- [ ] **Step 3: Redeploy the sidecar** (on the VPS)

```bash
cd ~/magnetos/claude-sidecar && git pull && docker compose up -d --build
```

---

### Task 8: Combined deploy (Stage 4 — both features)

**Files:** none (migration + config).

> This applies BOTH pending schema changes (`add_claude_code_skill_type` from the sidecar work + this feature's `client_ai_context`) in one migration, then seeds and wires Railway. **Hits the prod-shared DB — only with the user's explicit go.**

- [ ] **Step 1: Create + apply the migration** (bundles all pending schema diffs)

Run: `npx prisma migrate dev --name claude_code_and_client_ai_context`
Expected: one migration created + applied; client regenerated. (Additive: new enum value, `Skill.claudeCodeSkillName`, `ClientAccount.aiContext`, `SkillRun.clientAccountId`, nullable `SkillRun.clientId`.)

- [ ] **Step 2: Seed the GBP skill**

Run: `npx tsx scripts/seed-gbp-skill.ts`
Expected: `Seeded gbp-post-writer skill`.

- [ ] **Step 3: Set Railway env** (Railway dashboard → MagnetOS service → Variables)
```
CLAUDE_SIDECAR_URL   = https://api.magnetos.io
CLAUDE_SIDECAR_TOKEN = <the sidecar SIDECAR_BEARER_TOKEN>
```

- [ ] **Step 4: Full-suite gate + commit the migration**

Run: `npx tsc --noEmit && npx jest 2>&1 | tail -8`
Expected: tsc exit 0; suite green.
```bash
git add prisma/migrations
git commit -m "feat(db): migration for claude code skill type + client aiContext"
```

- [ ] **Step 5: Merge + deploy** (with user approval — never push unprompted)

```bash
git checkout staging && git merge --ff-only feat/claude-code-skill-sidecar
# push to trigger Railway deploy — ONLY on explicit user approval
```

- [ ] **Step 6: End-to-end verification**

1. `/analytics/clients` → open a client's **AI Context** → write brand voice → Save.
2. `/agents/skills/<gbp id>/edit` → **Test Run** tab → pick that client → fill business/type/topic → **Run**.
3. Frames stream live; the returned GBP post **reflects the brand voice** from the AI Context.
4. Confirm the `SkillRun` row persisted `COMPLETED` with `clientAccountId` set.
5. Verify light + dark mode of the run panel + modal.

---

## Self-Review

**Spec coverage:**
- §3.A schema → Task 1. ✅ (`aiContext` String, `clientAccountId` String, nullable `clientId`.)
- §3.B editor → Tasks 2 (actions) + 3 (modal/action). ✅
- §3.C run scoping → Task 4. ✅
- §3.D injection → Task 5. ✅ (incl. optional SKILL.md line → Task 7.)
- §3.E IA rename → Task 6. ✅
- Deploy/migration note (§2) → Task 8. ✅

**Placeholder scan:** No TBD/TODO. `<the sidecar SIDECAR_BEARER_TOKEN>` / `<gbp id>` are user-supplied runtime values, not deferred work.

**Type consistency:** `clientAccountId: string` used consistently (Task 1 schema → Task 4 runSkill create → Task 5 chain propagation). `getClientAiContext`/`updateClientAiContext` signatures match between Task 2 definition and Task 3 consumption. `listClientAccounts().map(r => ({ id, name: r.businessName }))` matches the `ClientAccountWithProject` shape (has `id` + `businessName`). `SkillRunWithRelations` include updated in BOTH `executor.ts` and `sidecar.ts` (Task 5). ✅

**Known assumptions to confirm during execution (non-blocking):**
1. `ClientsTable.tsx` prop threading (`onEditAiContext` mirrors existing `onEdit`) — follow the existing pattern exactly.
2. Nullable `clientId` — Task 1 Step 4 surfaces any pre-existing consumer that assumed non-null; the only known one (`executeChainSkill`) is handled in Task 5.
