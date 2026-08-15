# Client Brain — Phase 0.1 (Structured Brain + Tier 1 Editor) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the freeform `aiContext` blob with a structured, guided **Client Brain** (Core + Extended sections) editable from a friendly Tier 1 sheet in Client Management → Clients — without breaking current sidecar runs.

**Architecture:** Add a `ClientAccount.brain` JSON column with a typed/Zod-validated shape. A pure `brain.ts` module owns the section metadata, markdown rendering, and completeness math. New `getClientBrain`/`updateClientBrain` actions lazily migrate a legacy `aiContext` blob into `brain.legacy` on read, and on save render `brain` back into `aiContext` as a backcompat mirror so the sidecar (which reads `aiContext`) keeps working until Phase 0.3. A new `ClientBrainSheet` replaces `AiContextModal`.

**Tech Stack:** Next.js 16 / React 19 / TypeScript, Prisma 7 + PostgreSQL, Zod, Jest, Tailwind v4, shadcn/ui (Sheet), `sonner` toasts.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-15-client-brain-design.md` (§4.1 brain shape, §7.1 Tier 1, §9 phase 0.1).
- Migration is additive + nullable (`brain Json?`) → safe on the shared VPS DB. Apply non-interactively: `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` → write into a timestamped folder under `prisma/migrations/` → `npx prisma migrate deploy` → `npx prisma generate` (Prisma 7's `migrate dev` needs a TTY and fails in this environment).
- Actions gated `requireAdminOrManager()` (from `@/lib/agents/auth`), mirroring existing `getClientAiContext`/`updateClientAiContext` in `src/actions/clients.ts:337-359`.
- **Do not break the sidecar:** `src/lib/agents/skills/sidecar.ts:46` reads `run.clientAccount?.aiContext?.trim()`. `updateClientBrain` must keep `aiContext` populated with the rendered Brain.
- Path alias `@/*` → `src/*`. Components PascalCase; libs kebab-case; functions camelCase. Theme tokens only — never `rgba(255,255,255,x)` (design bar). Verify light + dark, responsive.
- Commit trailer exactly: `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`.
- Out of scope (Phase 0.2): AI "Build from website" and AI paste-organize. The Tier 1 paste box in this phase does a **raw import into `brain.legacy`** only — no LLM.

---

### Task 1: Schema — `ClientAccount.brain` column + migration

**Files:**
- Modify: `prisma/schema.prisma` (model `ClientAccount`, near `aiContext`)
- Migration: `prisma/migrations/<timestamp>_client_brain_column/migration.sql`

**Interfaces:**
- Produces: `ClientAccount.brain: Json | null`.

- [ ] **Step 1: Add the column**

In `model ClientAccount`, immediately after the `aiContext String? @db.Text` field, add:

```prisma
  // Structured Client Brain (Core + Extended sections). Replaces the freeform
  // aiContext blob; aiContext is kept as a rendered backcompat mirror until the
  // Phase 0.3 injection rework. Shape validated by clientBrainSchema.
  brain Json?
```

- [ ] **Step 2: Generate the migration SQL**

Run: `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`
Expected output (a single additive column):

```sql
-- AlterTable
ALTER TABLE "ClientAccount" ADD COLUMN     "brain" JSONB;
```

- [ ] **Step 3: Write the migration file**

Create `prisma/migrations/<YYYYMMDDHHMMSS>_client_brain_column/migration.sql` (timestamp lexicographically after `20260816003927_client_agent_bridge`) containing exactly the SQL from Step 2.

- [ ] **Step 4: Apply + regenerate**

Run: `npx prisma migrate deploy && npx prisma generate`
Expected: "following migration(s) have been applied: …_client_brain_column"; client regenerates.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(clients): add ClientAccount.brain structured column

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Pure Brain core — types, schema, sections, render, completeness

**Files:**
- Create: `src/lib/clients/brain.ts`
- Test: `src/lib/clients/__tests__/brain.test.ts`

**Interfaces:**
- Produces:
  - `BRAIN_VERSION = 1`
  - `interface ClientBrain { version: 1; core: {...5 optional strings}; extended: {...4 optional strings}; legacy?: string; updatedAt?: string; sourceHints?: string[] }`
  - `clientBrainSchema: z.ZodType<ClientBrain>`
  - `BRAIN_SECTIONS: ReadonlyArray<{ key: string; group: 'core' | 'extended'; label: string; prompt: string }>` (9 entries)
  - `emptyBrain(): ClientBrain`
  - `renderBrainToMarkdown(brain: ClientBrain): string`
  - `computeCompleteness(brain: ClientBrain): { filled: number; total: number; pct: number }`
  - `migrateAiContextToBrain(aiContext: string | null): ClientBrain`

- [ ] **Step 1: Write the failing tests**

```ts
import {
  clientBrainSchema, emptyBrain, renderBrainToMarkdown, computeCompleteness,
  migrateAiContextToBrain, BRAIN_SECTIONS, type ClientBrain,
} from '../brain'

const full = (): ClientBrain => ({
  version: 1,
  core: { businessSnapshot: 'Plumber in Austin', voiceTone: 'Warm, local', services: 'Drains', audience: 'Homeowners', dosDonts: 'No jargon' },
  extended: { differentiators: '24/7', competitors: 'RoolPlumb', reportingPrefs: 'Monthly', keyLinks: 'gbp.example' },
})

describe('BRAIN_SECTIONS', () => {
  it('has 5 core + 4 extended', () => {
    expect(BRAIN_SECTIONS.filter((s) => s.group === 'core')).toHaveLength(5)
    expect(BRAIN_SECTIONS.filter((s) => s.group === 'extended')).toHaveLength(4)
  })
})

describe('emptyBrain', () => {
  it('is a valid empty brain', () => {
    const b = emptyBrain()
    expect(b.version).toBe(1)
    expect(clientBrainSchema.safeParse(b).success).toBe(true)
    expect(computeCompleteness(b)).toEqual({ filled: 0, total: 9, pct: 0 })
  })
})

describe('clientBrainSchema', () => {
  it('accepts a full brain', () => expect(clientBrainSchema.safeParse(full()).success).toBe(true))
  it('rejects a wrong version', () => {
    expect(clientBrainSchema.safeParse({ ...full(), version: 2 }).success).toBe(false)
  })
})

describe('computeCompleteness', () => {
  it('counts filled sections out of 9', () => {
    expect(computeCompleteness(full())).toEqual({ filled: 9, total: 9, pct: 100 })
  })
  it('ignores whitespace-only + the legacy field', () => {
    const b: ClientBrain = { ...emptyBrain(), core: { ...emptyBrain().core, voiceTone: '  ' }, legacy: 'lots of text' }
    expect(computeCompleteness(b).filled).toBe(0)
  })
})

describe('renderBrainToMarkdown', () => {
  it('renders non-empty sections under labelled headings, skips empties', () => {
    const md = renderBrainToMarkdown({ ...emptyBrain(), core: { ...emptyBrain().core, voiceTone: 'Warm, local' } })
    expect(md).toContain('## Voice & tone')
    expect(md).toContain('Warm, local')
    expect(md).not.toContain('## Audience')
  })
  it('appends legacy content under an Imported heading', () => {
    const md = renderBrainToMarkdown({ ...emptyBrain(), legacy: 'old blob' })
    expect(md).toContain('## Imported context')
    expect(md).toContain('old blob')
  })
})

describe('migrateAiContextToBrain', () => {
  it('parks a legacy blob in .legacy, leaving sections empty', () => {
    const b = migrateAiContextToBrain('# Voice\n- warm')
    expect(b.legacy).toBe('# Voice\n- warm')
    expect(computeCompleteness(b).filled).toBe(0)
  })
  it('returns an empty brain for null/blank', () => {
    expect(migrateAiContextToBrain(null).legacy).toBeUndefined()
    expect(migrateAiContextToBrain('   ').legacy).toBeUndefined()
  })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx jest src/lib/clients/__tests__/brain.test.ts`
Expected: FAIL — `../brain` not found.

- [ ] **Step 3: Implement `src/lib/clients/brain.ts`**

```ts
import { z } from 'zod'

export const BRAIN_VERSION = 1 as const

export interface ClientBrain {
  version: 1
  core: {
    businessSnapshot?: string
    voiceTone?: string
    services?: string
    audience?: string
    dosDonts?: string
  }
  extended: {
    differentiators?: string
    competitors?: string
    reportingPrefs?: string
    keyLinks?: string
  }
  legacy?: string
  updatedAt?: string
  sourceHints?: string[]
}

const section = z.string().max(8000).optional()
export const clientBrainSchema = z.object({
  version: z.literal(1),
  core: z.object({
    businessSnapshot: section, voiceTone: section, services: section, audience: section, dosDonts: section,
  }),
  extended: z.object({
    differentiators: section, competitors: section, reportingPrefs: section, keyLinks: section,
  }),
  legacy: z.string().max(32768).optional(),
  updatedAt: z.string().optional(),
  sourceHints: z.array(z.string()).optional(),
}) satisfies z.ZodType<ClientBrain>

export const BRAIN_SECTIONS = [
  { key: 'businessSnapshot', group: 'core', label: 'Business snapshot', prompt: 'What does this client do? Where do they operate? Their website?' },
  { key: 'voiceTone', group: 'core', label: 'Voice & tone', prompt: 'How should content sound — formal, casual, punchy? Words to use or avoid?' },
  { key: 'services', group: 'core', label: 'Services & offers', prompt: 'What do they sell? Key packages or offers?' },
  { key: 'audience', group: 'core', label: 'Audience', prompt: 'Who are their customers?' },
  { key: 'dosDonts', group: 'core', label: "Do's & Don'ts", prompt: 'Anything the AI must never say or do? Forbidden topics, compliance rules?' },
  { key: 'differentiators', group: 'extended', label: 'Differentiators & proof', prompt: 'What makes them stand out? Guarantees, awards, testimonials?' },
  { key: 'competitors', group: 'extended', label: 'Competitors', prompt: 'Main competitors and how this client is positioned against them?' },
  { key: 'reportingPrefs', group: 'extended', label: 'Reporting & comms', prompt: 'How do they like updates? Cadence, who to contact, metrics they care about?' },
  { key: 'keyLinks', group: 'extended', label: 'Key links & assets', prompt: 'GBP, socials, brand assets, important URLs?' },
] as const

export function emptyBrain(): ClientBrain {
  return { version: 1, core: {}, extended: {} }
}

function sectionValue(brain: ClientBrain, group: 'core' | 'extended', key: string): string {
  const bucket = brain[group] as Record<string, string | undefined>
  return (bucket?.[key] ?? '').trim()
}

export function computeCompleteness(brain: ClientBrain): { filled: number; total: number; pct: number } {
  const total = BRAIN_SECTIONS.length
  const filled = BRAIN_SECTIONS.filter((s) => sectionValue(brain, s.group, s.key).length > 0).length
  return { filled, total, pct: Math.round((filled / total) * 100) }
}

export function renderBrainToMarkdown(brain: ClientBrain): string {
  const parts: string[] = []
  for (const s of BRAIN_SECTIONS) {
    const v = sectionValue(brain, s.group, s.key)
    if (v) parts.push(`## ${s.label}\n\n${v}`)
  }
  const legacy = (brain.legacy ?? '').trim()
  if (legacy) parts.push(`## Imported context\n\n${legacy}`)
  return parts.join('\n\n').trim()
}

export function migrateAiContextToBrain(aiContext: string | null): ClientBrain {
  const legacy = (aiContext ?? '').trim()
  return legacy ? { ...emptyBrain(), legacy } : emptyBrain()
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx jest src/lib/clients/__tests__/brain.test.ts`
Expected: PASS (all cases).

- [ ] **Step 5: Commit**

```bash
git add src/lib/clients/brain.ts src/lib/clients/__tests__/brain.test.ts
git commit -m "feat(clients): pure Client Brain core (schema, render, completeness)

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Server actions — `getClientBrain` / `updateClientBrain`

**Files:**
- Modify: `src/actions/clients.ts` (append after `updateClientAiContext` at ~line 359)
- Test: `src/actions/__tests__/client-brain.test.ts`

**Interfaces:**
- Consumes: `clientBrainSchema`, `emptyBrain`, `renderBrainToMarkdown`, `migrateAiContextToBrain` (Task 2); `prisma`, `requireAdminOrManager`, `revalidatePath`.
- Produces:
  - `getClientBrain(id: string): Promise<{ brain: ClientBrain; advancedSummary: { ragDocs: number; profile: string } }>` — returns `brain` (persisted, or lazily migrated from `aiContext`, or empty). `advancedSummary` is static in this phase: `{ ragDocs: 0, profile: 'Core (default)' }` (Tier 2 fills it in Phase 0.4).
  - `updateClientBrain(id: string, brain: ClientBrain): Promise<{ ok: true } | { error: string }>` — Zod-validates, stamps `updatedAt`, writes `brain` **and** the rendered `aiContext` mirror, revalidates `/analytics/clients`.

- [ ] **Step 1: Write the failing tests**

```ts
const prismaMock = { clientAccount: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/agents/auth', () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }),
}))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

import { getClientBrain, updateClientBrain } from '@/actions/clients'
import { emptyBrain, type ClientBrain } from '@/lib/clients/brain'

beforeEach(() => jest.clearAllMocks())

const full = (): ClientBrain => ({
  version: 1,
  core: { businessSnapshot: 'B', voiceTone: 'V', services: 'S', audience: 'A', dosDonts: 'D' },
  extended: {},
})

describe('getClientBrain', () => {
  it('returns a persisted brain as-is', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: full(), aiContext: null })
    const r = await getClientBrain('c1')
    expect(r.brain.core.voiceTone).toBe('V')
    expect(r.advancedSummary).toEqual({ ragDocs: 0, profile: 'Core (default)' })
  })
  it('lazily migrates a legacy aiContext blob into .legacy', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: null, aiContext: '# old' })
    const r = await getClientBrain('c1')
    expect(r.brain.legacy).toBe('# old')
  })
  it('returns an empty brain when nothing exists', async () => {
    prismaMock.clientAccount.findUnique.mockResolvedValue({ brain: null, aiContext: null })
    expect((await getClientBrain('c1')).brain).toEqual(emptyBrain())
  })
})

describe('updateClientBrain', () => {
  it('validates, writes brain + rendered aiContext mirror', async () => {
    prismaMock.clientAccount.update.mockResolvedValue({ id: 'c1' })
    const res = await updateClientBrain('c1', full())
    expect(res).toEqual({ ok: true })
    const arg = prismaMock.clientAccount.update.mock.calls[0][0]
    expect(arg.where).toEqual({ id: 'c1' })
    expect(arg.data.brain.core.voiceTone).toBe('V')
    expect(arg.data.brain.updatedAt).toEqual(expect.any(String))
    expect(arg.data.aiContext).toContain('## Voice & tone')
  })
  it('rejects an invalid brain without writing', async () => {
    const res = await updateClientBrain('c1', { version: 2 } as unknown as ClientBrain)
    expect('error' in res).toBe(true)
    expect(prismaMock.clientAccount.update).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx jest src/actions/__tests__/client-brain.test.ts`
Expected: FAIL — `getClientBrain` not exported.

- [ ] **Step 3: Implement the actions**

At the top of `src/actions/clients.ts`, ensure these imports exist (add what's missing):

```ts
import {
  clientBrainSchema, emptyBrain, renderBrainToMarkdown, migrateAiContextToBrain,
  type ClientBrain,
} from "@/lib/clients/brain";
```

Append after `updateClientAiContext`:

```ts
// --- Structured Client Brain (Tier 1). Supersedes the aiContext blob; keeps
// aiContext populated as a backcompat mirror for the sidecar until Phase 0.3. ---

export async function getClientBrain(
  id: string
): Promise<{ brain: ClientBrain; advancedSummary: { ragDocs: number; profile: string } }> {
  await requireAdminOrManager();
  const row = await prisma.clientAccount.findUnique({
    where: { id },
    select: { brain: true, aiContext: true },
  });
  const advancedSummary = { ragDocs: 0, profile: "Core (default)" };
  if (row?.brain) {
    const parsed = clientBrainSchema.safeParse(row.brain);
    if (parsed.success) return { brain: parsed.data, advancedSummary };
  }
  return { brain: migrateAiContextToBrain(row?.aiContext ?? null), advancedSummary };
}

export async function updateClientBrain(
  id: string,
  brain: ClientBrain
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  const parsed = clientBrainSchema.safeParse(brain);
  if (!parsed.success) {
    return { error: "Invalid Brain data." };
  }
  const stamped: ClientBrain = { ...parsed.data, updatedAt: new Date().toISOString() };
  await prisma.clientAccount.update({
    where: { id },
    data: {
      brain: stamped as unknown as Prisma.InputJsonValue,
      aiContext: renderBrainToMarkdown(stamped),
    },
  });
  revalidatePath("/analytics/clients");
  return { ok: true };
}
```

(If `Prisma` isn't already imported in this file, add `import type { Prisma } from "@prisma/client";`. `emptyBrain` is imported for the test's equality check but not needed in the action body — the action returns `migrateAiContextToBrain(...)` which yields an empty brain when there's no context. Do not add an unused import; only import what the action file references — `clientBrainSchema`, `renderBrainToMarkdown`, `migrateAiContextToBrain`, `ClientBrain`.)

- [ ] **Step 4: Run to verify they pass**

Run: `npx jest src/actions/__tests__/client-brain.test.ts`
Expected: PASS.

- [ ] **Step 5: Regression + typecheck**

Run: `npx jest src/actions/__tests__/client-ai-context.test.ts && npx tsc --noEmit`
Expected: PASS (old aiContext actions untouched).

- [ ] **Step 6: Commit**

```bash
git add src/actions/clients.ts src/actions/__tests__/client-brain.test.ts
git commit -m "feat(clients): getClientBrain/updateClientBrain actions with aiContext mirror

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: `ClientBrainSheet` — the guided Tier 1 editor

**Files:**
- Create: `src/components/analytics/clients/ClientBrainSheet.tsx`
- Reference (do not rewrite): `src/components/analytics/clients/ClientEditSheet.tsx` (Sheet usage + styling patterns), `src/components/analytics/clients/AiContextModal.tsx` (load/save flow being replaced)

**Interfaces:**
- Consumes: `getClientBrain`, `updateClientBrain` (Task 3); `BRAIN_SECTIONS`, `computeCompleteness`, `emptyBrain`, `type ClientBrain` (Task 2).
- Produces: `export function ClientBrainSheet({ open, clientId, businessName, onOpenChange, onSaved }: { open: boolean; clientId: string | null; businessName: string; onOpenChange: (o: boolean) => void; onSaved?: () => void })`.

**UI requirements (spec §7.1 / §7.3):** full-height right Sheet (reuse the `@/components/ui/sheet` primitives that `ClientEditSheet.tsx` imports). Header: "Brain — {businessName}" + one-line helper. A **completeness meter** (e.g. `4/9 sections`) with a thin progress bar using theme tokens (`bg-primary`, track `bg-muted`). Body: two labelled groups **Core** and **Extended**; each `BRAIN_SECTIONS` entry renders its `label`, its `prompt` as muted helper text, and a `<textarea>` bound to `brain[group][key]`. A collapsible **"Imported context"** block shown only when `brain.legacy` is non-empty: a read-only view of the legacy text + a muted note "Move this into the sections above, then clear it." with a "Clear imported" button that sets `legacy` to `''`. A **paste box** ("Paste any existing context here") that appends into `brain.legacy` (raw import — no AI in this phase). A read-only **Advanced-data card**: shows `advancedSummary` ("No reference documents · Context profile: Core (default)") with a disabled "Set up advanced data →" link + tooltip "Available soon" (Tier 2 wires it in Phase 0.4). Footer: Cancel + Save (Save calls `updateClientBrain`, toasts via `sonner`, calls `onSaved`, closes). Fully responsive: single column, textareas `min-h` reasonable, sheet width `w-full sm:max-w-xl`. Light + dark via tokens only.

- [ ] **Step 1: Implement the component**

Create `src/components/analytics/clients/ClientBrainSheet.tsx`:

```tsx
'use client'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Sparkles, FileText, Lock } from 'lucide-react'
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetFooter,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { getClientBrain, updateClientBrain } from '@/actions/clients'
import { BRAIN_SECTIONS, computeCompleteness, emptyBrain, type ClientBrain } from '@/lib/clients/brain'

export function ClientBrainSheet({
  open, clientId, businessName, onOpenChange, onSaved,
}: {
  open: boolean
  clientId: string | null
  businessName: string
  onOpenChange: (o: boolean) => void
  onSaved?: () => void
}) {
  const [brain, setBrain] = useState<ClientBrain>(emptyBrain())
  const [advanced, setAdvanced] = useState({ ragDocs: 0, profile: 'Core (default)' })
  const [paste, setPaste] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open || !clientId) return
    let active = true
    setLoading(true)
    getClientBrain(clientId)
      .then((r) => { if (active) { setBrain(r.brain); setAdvanced(r.advancedSummary) } })
      .catch(() => { if (active) setBrain(emptyBrain()) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [open, clientId])

  const completeness = useMemo(() => computeCompleteness(brain), [brain])

  const setSection = (group: 'core' | 'extended', key: string, value: string) =>
    setBrain((b) => ({ ...b, [group]: { ...b[group], [key]: value } }))

  const save = async () => {
    if (!clientId) return
    setSaving(true)
    const res = await updateClientBrain(clientId, brain)
    setSaving(false)
    if ('error' in res) { toast.error(res.error); return }
    toast.success('Brain saved')
    onSaved?.()
    onOpenChange(false)
  }

  const legacy = (brain.legacy ?? '').trim()

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
        <SheetHeader className="border-b border-border/60 p-5">
          <SheetTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" /> Brain — {businessName}
          </SheetTitle>
          <SheetDescription>
            The client&apos;s AI context. Used by every automation and skill run for this client.
          </SheetDescription>
          <div className="mt-2">
            <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Completeness</span>
              <span className="tabular-nums">{completeness.filled}/{completeness.total} sections</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${completeness.pct}%` }} />
            </div>
          </div>
        </SheetHeader>

        <div className="flex-1 space-y-6 overflow-auto p-5">
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <>
              {(['core', 'extended'] as const).map((group) => (
                <section key={group} className="space-y-4">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {group === 'core' ? 'Core' : 'Extended'}
                  </h3>
                  {BRAIN_SECTIONS.filter((s) => s.group === group).map((s) => (
                    <div key={s.key} className="space-y-1.5">
                      <label className="text-[13px] font-medium text-foreground">{s.label}</label>
                      <p className="text-[11px] text-muted-foreground">{s.prompt}</p>
                      <textarea
                        value={(brain[group] as Record<string, string | undefined>)[s.key] ?? ''}
                        onChange={(e) => setSection(group, s.key, e.target.value)}
                        className="min-h-[72px] w-full resize-y rounded-md border border-border/60 bg-background p-2.5 text-[13px] leading-relaxed"
                      />
                    </div>
                  ))}
                </section>
              ))}

              {legacy && (
                <section className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[12px] font-semibold text-amber-600 dark:text-amber-400">Imported context</h3>
                    <Button size="sm" variant="ghost" onClick={() => setBrain((b) => ({ ...b, legacy: '' }))}>
                      Clear imported
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">Move this into the sections above, then clear it.</p>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background/60 p-2 text-[12px]">{legacy}</pre>
                </section>
              )}

              <section className="space-y-1.5">
                <label className="text-[13px] font-medium text-foreground">Paste existing context</label>
                <p className="text-[11px] text-muted-foreground">Paste anything you already have; it&apos;s imported below for you to sort into sections.</p>
                <textarea
                  value={paste}
                  onChange={(e) => setPaste(e.target.value)}
                  className="min-h-[60px] w-full resize-y rounded-md border border-border/60 bg-background p-2.5 text-[13px]"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!paste.trim()}
                  onClick={() => {
                    setBrain((b) => ({ ...b, legacy: [(b.legacy ?? '').trim(), paste.trim()].filter(Boolean).join('\n\n') }))
                    setPaste('')
                  }}
                >
                  Import
                </Button>
              </section>

              <section className="rounded-lg border border-border/60 bg-muted/30 p-3">
                <div className="flex items-center gap-2 text-[12px] font-medium">
                  <FileText className="h-3.5 w-3.5 text-muted-foreground" /> Advanced data
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {advanced.ragDocs === 0 ? 'No reference documents' : `${advanced.ragDocs} reference documents`} · Context profile: {advanced.profile}
                </p>
                <span className="mt-2 inline-flex cursor-not-allowed items-center gap-1 text-[11px] text-muted-foreground/70" title="Available soon">
                  <Lock className="h-3 w-3" /> Set up advanced data →
                </span>
              </section>
            </>
          )}
        </div>

        <SheetFooter className="border-t border-border/60 p-4">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || loading}>{saving ? 'Saving…' : 'Save'}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
```

- [ ] **Step 2: Verify Sheet primitive imports exist**

Run: `npx tsc --noEmit`
Expected: PASS. If `@/components/ui/sheet` exports differ (e.g. no `SheetFooter`), open `src/components/ui/sheet.tsx`, match the exported names, and adjust the import + usage to match `ClientEditSheet.tsx`'s actual pattern. Re-run `tsc` until clean.

- [ ] **Step 3: Commit**

```bash
git add src/components/analytics/clients/ClientBrainSheet.tsx
git commit -m "feat(clients): guided Client Brain editor sheet (Tier 1)

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Swap the modal for the sheet + browser verification

**Files:**
- Modify: `src/components/analytics/clients/ClientsAdminView.tsx` (import + render at ~line 20 / ~312)
- Modify: `src/components/analytics/clients/ClientsTable.tsx` (row action label ~line 341)
- Delete: `src/components/analytics/clients/AiContextModal.tsx`

**Interfaces:**
- Consumes: `ClientBrainSheet` (Task 4).

- [ ] **Step 1: Swap the component in `ClientsAdminView.tsx`**

Replace `import { AiContextModal } from "./AiContextModal";` with `import { ClientBrainSheet } from "./ClientBrainSheet";`. Replace the `<AiContextModal ... />` render block with `<ClientBrainSheet ... />` passing the identical props (`open={aiCtxOpen}`, `clientId={aiCtxClient?.id ?? null}`, `businessName={aiCtxClient?.businessName ?? ""}`, `onOpenChange`, `onSaved`). Leave the `aiCtxOpen`/`aiCtxClient` state names as-is (renaming is optional churn).

- [ ] **Step 2: Relabel the row action in `ClientsTable.tsx`**

Change the `IconBtn title="AI Context"` to `title="Brain"` (keep the `Sparkles` icon). No handler change.

- [ ] **Step 3: Delete the retired modal**

Run: `git rm src/components/analytics/clients/AiContextModal.tsx`
(The old `getClientAiContext`/`updateClientAiContext` actions **stay** — the sidecar mirror + their test still use them.)

- [ ] **Step 4: Typecheck + full test suite**

Run: `npx tsc --noEmit && npx jest`
Expected: PASS; no reference to the deleted modal remains (tsc catches stragglers).

- [ ] **Step 5: Browser-verify (manual — user runs the dev server)**

The user runs `npm run dev`. Then, on `/analytics/clients`: open a client's **Brain** (Sparkles). Verify: sections render with prompts; typing updates the completeness meter live; a client that had old `aiContext` shows its text in the amber **Imported context** block; Save toasts and persists (reopen shows saved values); the paste box imports into Imported; the Advanced-data card shows the disabled link. Check **light and dark** and a **narrow (mobile) width** — single column, no overflow, meter + cards legible. Fix any theme/responsive issues in `ClientBrainSheet.tsx` and re-verify.

- [ ] **Step 6: Commit**

```bash
git add src/components/analytics/clients/ClientsAdminView.tsx src/components/analytics/clients/ClientsTable.tsx
git rm src/components/analytics/clients/AiContextModal.tsx
git commit -m "feat(clients): mount Brain sheet, retire AiContextModal

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage (spec §4.1, §7.1, §9 phase 0.1):**
- `ClientAccount.brain` typed JSON (§4.1) → Task 1 + Task 2 (`clientBrainSchema`). ✔
- Zod validation → Task 2 + enforced in `updateClientBrain` Task 3. ✔
- Core (5) + Extended (4) sections with plain-language prompts (§7.1) → Task 2 `BRAIN_SECTIONS`, rendered Task 4. ✔
- Completeness meter (§7.1) → Task 2 `computeCompleteness`, UI Task 4. ✔
- Migrate `aiContext` → brain, render brain → `aiContext` mirror so sidecar keeps working (§9) → Task 3 (lazy migrate on read; mirror on write). ✔
- Paste box, raw import (no AI this phase) → Task 4; AI organize deferred to 0.2. ✔
- Advanced-data summary card w/ inert link (§7.1) → Task 4. ✔
- Replace cramped modal with friendly surface (§7.1) → Task 4 Sheet + Task 5 swap. ✔
- Responsive, light + dark (§7.3) → Task 4 requirements + Task 5 browser verify. ✔

**Placeholder scan:** none — all code steps carry real code; the one UI task with manual verification lists concrete checks.

**Type consistency:** `ClientBrain` shape (Task 2) consumed identically in Tasks 3–4; `getClientBrain`/`updateClientBrain` signatures match across action (Task 3), test (Task 3), and component (Task 4); `BRAIN_SECTIONS` group/key strings drive render (Task 4) and completeness (Task 2) off the same source.

**Deviation note carried from Phase 0.0:** migrations are created via `migrate diff` + `migrate deploy` (not `migrate dev`) because the environment is non-interactive.
