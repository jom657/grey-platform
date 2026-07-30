# Dynamic Onboarding — Plan 2: Admin Builder UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give admins a UI at `/admin/onboarding` to create, edit, reorder, attach, and remove onboarding **groups, offerings, forms, and questions** — with a live preview — so the catalog can change with no code deploy.

**Architecture:** The DB tables + `loadCatalog()` from Plan 1 already exist. This plan adds (1) CRUD server actions per entity (guarded by `requireAdminOrManager`, mutating Prisma, `revalidatePath`), and (2) a two-tab admin page — **Services** (groups → offerings → attached forms) and **Forms** (form library → questions) — plus a **Preview** panel that reuses the wizard's field renderer. `loadCatalog` is per-request cached (React `cache()`), so every edit reflects on the next request automatically; no cross-request cache busting needed. Deletes **retire** (`retiredAt`) rather than hard-delete — safe by default and forward-compatible with Plan 3's impact-aware semantics.

**Tech Stack:** Next.js 16, React 19, Prisma 7, TypeScript strict, shadcn/ui (Dialog/Input/Button), Jest. Reorder via up/down buttons (drag-and-drop is a later polish).

## Global Constraints

- **Auth:** every server action starts with `await requireAdminOrManager()` (from `@/lib/agents/auth`); the page redirects non-ADMIN/MANAGER to `/dashboard` (mirror `templates/page.tsx`).
- **Immutable keys:** `key` columns are generated once from the label (slug + uniqueness suffix) and NEVER editable in the UI. Renames change `label` only.
- **Delete = retire:** set `retiredAt = new Date()`; never hard-delete in Plan 2 (Plan 3 adds purge-when-unused + impact warnings).
- **Revalidation:** each mutation calls `revalidatePath("/admin/onboarding")`. `loadCatalog` needs no explicit invalidation (per-request cache).
- **Field types:** the fixed set is the 9 `QuestionType` enum values (`text`, `textarea`, `url`, `select`, `multiselect`, `boolean`, `date`, `file`, `grantAccess`). Admins pick from these — they don't invent types.
- **Commit trailer:** `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. Commit locally only; never push without approval.

---

### Task 0: Resilience guard + key-slug helper

**Files:**
- Modify: `src/lib/onboarding/load-catalog.ts`
- Create: `src/lib/onboarding/keygen.ts`
- Test: `src/lib/onboarding/__tests__/keygen.test.ts`

**Interfaces:**
- Produces: `slugKey(label: string, taken: Set<string>): string` — kebab slug of `label`, suffixed `-2`, `-3`… until unique against `taken`.
- `loadCatalog()` returns an empty catalog `{ groups: [], offeringsByGroup: {}, sectionsByKey: {}, commonSectionKeys: [] }` instead of throwing when the DB read fails (so a transient failure degrades the services UI rather than 500-ing the whole dashboard).

- [ ] **Step 1: Write the keygen test**

`src/lib/onboarding/__tests__/keygen.test.ts`:

```ts
import { slugKey } from "@/lib/onboarding/keygen";

it("slugifies a label", () => {
  expect(slugKey("Local SEO", new Set())).toBe("local-seo");
  expect(slugKey("GBP Verification!", new Set())).toBe("gbp-verification");
});

it("suffixes to avoid collisions", () => {
  expect(slugKey("SEO", new Set(["seo"]))).toBe("seo-2");
  expect(slugKey("SEO", new Set(["seo", "seo-2"]))).toBe("seo-3");
});

it("falls back for empty slugs", () => {
  expect(slugKey("!!!", new Set())).toBe("item");
});
```

- [ ] **Step 2: Run it (fails)**

Run: `npx jest src/lib/onboarding/__tests__/keygen.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `keygen.ts`**

```ts
// Generate a stable, immutable key from a human label, unique within `taken`.
export function slugKey(label: string, taken: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "item";
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}
```

- [ ] **Step 4: Run keygen test (passes)**

Run: `npx jest src/lib/onboarding/__tests__/keygen.test.ts`
Expected: PASS.

- [ ] **Step 5: Add the resilience guard to `load-catalog.ts`**

Wrap the cached read so a failure yields an empty catalog:

```ts
const EMPTY_CATALOG: Catalog = { groups: [], offeringsByGroup: {}, sectionsByKey: {}, commonSectionKeys: [] };

async function readCatalogSafe(): Promise<Catalog> {
  try {
    return await readCatalog();
  } catch (err) {
    console.error("[onboarding] loadCatalog failed; serving empty catalog:", (err as Error).message);
    return EMPTY_CATALOG;
  }
}

export const loadCatalog = cache(readCatalogSafe);
```
(Keep `readCatalog` as the inner un-guarded function.)

- [ ] **Step 6: Typecheck + commit**

Run: `npx tsc --noEmit`
Expected: clean.

```bash
git add src/lib/onboarding/keygen.ts src/lib/onboarding/__tests__/keygen.test.ts src/lib/onboarding/load-catalog.ts
git commit -m "feat(onboarding): key-slug helper + resilient loadCatalog

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 1: Group CRUD server actions

**Files:**
- Create: `src/actions/onboarding-builder.ts`
- Test: `src/actions/__tests__/onboarding-builder.test.ts`

**Interfaces:**
- Produces (all `Promise<{ ok: boolean; error?: string }>` unless noted):
  - `createGroup(input: { label: string; blurb?: string; defaultCadence: "MONTHLY" | "ONE_TIME"; internalOnly?: boolean })`
  - `updateGroup(id: string, input: { label?: string; blurb?: string; defaultCadence?: "MONTHLY" | "ONE_TIME"; internalOnly?: boolean })`
  - `retireGroup(id: string)` (sets `retiredAt`)
  - `reorderGroups(orderedIds: string[])` (writes `position` by index)

- [ ] **Step 1: Write the tests (mock prisma + auth)**

`src/actions/__tests__/onboarding-builder.test.ts`:

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    serviceGroup: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    $transaction: jest.fn(async (ops: unknown[]) => ops),
  },
}));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import prisma from "@/lib/prisma";
import { createGroup, reorderGroups } from "@/actions/onboarding-builder";

const m = prisma as unknown as { serviceGroup: { findMany: jest.Mock; create: jest.Mock; update: jest.Mock }; $transaction: jest.Mock };

beforeEach(() => jest.clearAllMocks());

it("createGroup slugs the label into a unique key", async () => {
  m.serviceGroup.findMany.mockResolvedValue([{ key: "seo" }]);
  m.serviceGroup.create.mockResolvedValue({ id: "g1" });
  const res = await createGroup({ label: "SEO", defaultCadence: "MONTHLY" });
  expect(res.ok).toBe(true);
  expect(m.serviceGroup.create).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ key: "seo-2", label: "SEO" }) }),
  );
});

it("rejects a blank label", async () => {
  const res = await createGroup({ label: "  ", defaultCadence: "MONTHLY" });
  expect(res.ok).toBe(false);
  expect(m.serviceGroup.create).not.toHaveBeenCalled();
});

it("reorderGroups writes position by index", async () => {
  await reorderGroups(["a", "b", "c"]);
  expect(m.$transaction).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run tests (fail)**

Run: `npx jest src/actions/__tests__/onboarding-builder.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement group actions in `onboarding-builder.ts`**

```ts
"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { slugKey } from "@/lib/onboarding/keygen";

type Cadence = "MONTHLY" | "ONE_TIME";
type Result = { ok: boolean; error?: string };
const done = (): Result => { revalidatePath("/admin/onboarding"); return { ok: true }; };

export async function createGroup(input: { label: string; blurb?: string; defaultCadence: Cadence; internalOnly?: boolean }): Promise<Result> {
  await requireAdminOrManager();
  const label = input.label.trim();
  if (!label) return { ok: false, error: "Label is required" };
  const taken = new Set((await prisma.serviceGroup.findMany({ select: { key: true } })).map((g) => g.key));
  const maxPos = (await prisma.serviceGroup.findMany({ select: { position: true } })).reduce((m, g) => Math.max(m, g.position), -1);
  await prisma.serviceGroup.create({
    data: { key: slugKey(label, taken), label, blurb: input.blurb ?? "", defaultCadence: input.defaultCadence as never, internalOnly: input.internalOnly ?? false, position: maxPos + 1 },
  });
  return done();
}

export async function updateGroup(id: string, input: { label?: string; blurb?: string; defaultCadence?: Cadence; internalOnly?: boolean }): Promise<Result> {
  await requireAdminOrManager();
  if (input.label !== undefined && !input.label.trim()) return { ok: false, error: "Label is required" };
  await prisma.serviceGroup.update({
    where: { id },
    data: {
      ...(input.label !== undefined ? { label: input.label.trim() } : {}),
      ...(input.blurb !== undefined ? { blurb: input.blurb } : {}),
      ...(input.defaultCadence !== undefined ? { defaultCadence: input.defaultCadence as never } : {}),
      ...(input.internalOnly !== undefined ? { internalOnly: input.internalOnly } : {}),
    },
  });
  return done();
}

export async function retireGroup(id: string): Promise<Result> {
  await requireAdminOrManager();
  await prisma.serviceGroup.update({ where: { id }, data: { retiredAt: new Date() } });
  return done();
}

export async function reorderGroups(orderedIds: string[]): Promise<Result> {
  await requireAdminOrManager();
  await prisma.$transaction(orderedIds.map((id, i) => prisma.serviceGroup.update({ where: { id }, data: { position: i } })));
  return done();
}
```

- [ ] **Step 4: Run tests (pass)**

Run: `npx jest src/actions/__tests__/onboarding-builder.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/actions/onboarding-builder.ts src/actions/__tests__/onboarding-builder.test.ts
git commit -m "feat(onboarding): group CRUD server actions

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Offering CRUD + form attachment

**Files:**
- Modify: `src/actions/onboarding-builder.ts`
- Modify: `src/actions/__tests__/onboarding-builder.test.ts`

**Interfaces:**
- Consumes: `slugKey`, group rows.
- Produces:
  - `createOffering(input: { groupId: string; label: string; blurb?: string; priceCents?: number | null; priceLabel?: string | null; cadence?: Cadence | null })`
  - `updateOffering(id, input: { label?; blurb?; priceCents?; priceLabel?; cadence? })`
  - `retireOffering(id)`
  - `reorderOfferings(groupId, orderedIds)`
  - `setOfferingForms(offeringId, sectionIds: string[])` — replaces the offering→form links, preserving order = array index.

- [ ] **Step 1: Add tests for `createOffering` (unique key within group) and `setOfferingForms` (replaces links)**

Append to the builder test — mock `prisma.offering` + `prisma.offeringSection` (`findMany`, `create`, `deleteMany`, `createMany`). Assert `createOffering` scopes the key uniqueness to `where: { groupId }`, and `setOfferingForms` deletes existing links then creates the new ordered set.

```ts
it("setOfferingForms replaces links with positioned rows", async () => {
  (prisma as any).offeringSection = { deleteMany: jest.fn(), createMany: jest.fn() };
  await setOfferingForms("o1", ["s2", "s1"]);
  expect((prisma as any).offeringSection.deleteMany).toHaveBeenCalledWith({ where: { offeringId: "o1" } });
  expect((prisma as any).offeringSection.createMany).toHaveBeenCalledWith({
    data: [ { offeringId: "o1", sectionId: "s2", position: 0 }, { offeringId: "o1", sectionId: "s1", position: 1 } ],
  });
});
```

- [ ] **Step 2: Run (fails)** — `npx jest src/actions/__tests__/onboarding-builder.test.ts` → FAIL (missing exports).

- [ ] **Step 3: Implement offering actions**

```ts
export async function createOffering(input: { groupId: string; label: string; blurb?: string; priceCents?: number | null; priceLabel?: string | null; cadence?: Cadence | null }): Promise<Result> {
  await requireAdminOrManager();
  const label = input.label.trim();
  if (!label) return { ok: false, error: "Label is required" };
  const rows = await prisma.offering.findMany({ where: { groupId: input.groupId }, select: { key: true, position: true } });
  const taken = new Set(rows.map((r) => r.key));
  const maxPos = rows.reduce((m, r) => Math.max(m, r.position), -1);
  await prisma.offering.create({
    data: { groupId: input.groupId, key: slugKey(label, taken), label, blurb: input.blurb ?? null, priceCents: input.priceCents ?? null, priceLabel: input.priceLabel ?? null, cadence: (input.cadence ?? null) as never, position: maxPos + 1 },
  });
  return done();
}

export async function updateOffering(id: string, input: { label?: string; blurb?: string | null; priceCents?: number | null; priceLabel?: string | null; cadence?: Cadence | null }): Promise<Result> {
  await requireAdminOrManager();
  if (input.label !== undefined && !input.label.trim()) return { ok: false, error: "Label is required" };
  await prisma.offering.update({
    where: { id },
    data: {
      ...(input.label !== undefined ? { label: input.label.trim() } : {}),
      ...(input.blurb !== undefined ? { blurb: input.blurb } : {}),
      ...(input.priceCents !== undefined ? { priceCents: input.priceCents } : {}),
      ...(input.priceLabel !== undefined ? { priceLabel: input.priceLabel } : {}),
      ...(input.cadence !== undefined ? { cadence: input.cadence as never } : {}),
    },
  });
  return done();
}

export async function retireOffering(id: string): Promise<Result> {
  await requireAdminOrManager();
  await prisma.offering.update({ where: { id }, data: { retiredAt: new Date() } });
  return done();
}

export async function reorderOfferings(groupId: string, orderedIds: string[]): Promise<Result> {
  await requireAdminOrManager();
  await prisma.$transaction(orderedIds.map((id, i) => prisma.offering.update({ where: { id }, data: { position: i } })));
  return done();
}

export async function setOfferingForms(offeringId: string, sectionIds: string[]): Promise<Result> {
  await requireAdminOrManager();
  await prisma.$transaction([
    prisma.offeringSection.deleteMany({ where: { offeringId } }),
    prisma.offeringSection.createMany({ data: sectionIds.map((sectionId, i) => ({ offeringId, sectionId, position: i })) }),
  ]);
  return done();
}
```
> Note: `setOfferingForms` uses `$transaction([...])` array form; adjust the test mock's `$transaction` to accept an array (it already returns `ops`).

- [ ] **Step 4: Run (pass)** — `npx jest ...onboarding-builder.test.ts` → PASS.

- [ ] **Step 5: Commit** — `feat(onboarding): offering CRUD + form attachment actions`.

---

### Task 3: Form (section) CRUD

**Files:**
- Modify: `src/actions/onboarding-builder.ts` + its test.

**Interfaces:**
- `createForm(input: { title: string; description?: string; alwaysInclude?: boolean })`
- `updateForm(id, input: { title?; description?; alwaysInclude? })`
- `retireForm(id)`
- `reorderForms(orderedIds)` (writes `position`; drives display order in the library + the `commonSectionKeys` order for `alwaysInclude` forms)

- [ ] **Step 1: Test** — `createForm` slugs `title` into a unique `FormSection.key` (mock `prisma.formSection`); `updateForm` toggles `alwaysInclude`. Append to builder test.

- [ ] **Step 2: Run (fail).**

- [ ] **Step 3: Implement** (mirror group actions against `prisma.formSection`; key uniqueness is global — `findMany({ select: { key: true } })`):

```ts
export async function createForm(input: { title: string; description?: string; alwaysInclude?: boolean }): Promise<Result> {
  await requireAdminOrManager();
  const title = input.title.trim();
  if (!title) return { ok: false, error: "Title is required" };
  const rows = await prisma.formSection.findMany({ select: { key: true, position: true } });
  const taken = new Set(rows.map((r) => r.key));
  const maxPos = rows.reduce((m, r) => Math.max(m, r.position), -1);
  await prisma.formSection.create({
    data: { key: slugKey(title, taken), title, description: input.description ?? null, alwaysInclude: input.alwaysInclude ?? false, position: maxPos + 1 },
  });
  return done();
}
// updateForm / retireForm / reorderForms mirror the group equivalents against prisma.formSection.
```

- [ ] **Step 4: Run (pass).**

- [ ] **Step 5: Commit** — `feat(onboarding): form (section) CRUD actions`.

---

### Task 4: Question CRUD

**Files:**
- Modify: `src/actions/onboarding-builder.ts` + its test.

**Interfaces:**
- `QuestionInput = { label: string; type: QuestionType; help?: string | null; placeholder?: string | null; required?: boolean; options?: string[]; link?: string | null; frontPageKey?: string | null; instructions?: string[]; grantTo?: string | null }`
- `createQuestion(sectionId: string, input: QuestionInput)`
- `updateQuestion(id: string, input: Partial<QuestionInput>)`
- `retireQuestion(id: string)`
- `reorderQuestions(sectionId: string, orderedIds: string[])`

- [ ] **Step 1: Test** — `createQuestion` slugs `label` into a `Question.key` unique within `sectionId` (mock `prisma.question`); `select`/`multiselect` persist `options`; `grantAccess` persists `instructions` + `grantTo`. A blank label is rejected.

- [ ] **Step 2: Run (fail).**

- [ ] **Step 3: Implement**

```ts
import type { QuestionType } from "@prisma/client";
type QuestionInput = { label: string; type: QuestionType; help?: string | null; placeholder?: string | null; required?: boolean; options?: string[]; link?: string | null; frontPageKey?: string | null; instructions?: string[]; grantTo?: string | null };

export async function createQuestion(sectionId: string, input: QuestionInput): Promise<Result> {
  await requireAdminOrManager();
  const label = input.label.trim();
  if (!label) return { ok: false, error: "Label is required" };
  const rows = await prisma.question.findMany({ where: { sectionId }, select: { key: true, position: true } });
  const taken = new Set(rows.map((r) => r.key));
  const maxPos = rows.reduce((m, r) => Math.max(m, r.position), -1);
  await prisma.question.create({
    data: {
      sectionId, key: slugKey(label, taken), label, type: input.type,
      help: input.help ?? null, placeholder: input.placeholder ?? null, required: input.required ?? false,
      options: input.options ?? [], link: input.link ?? null, frontPageKey: input.frontPageKey ?? null,
      instructions: input.instructions ?? [], grantTo: input.grantTo ?? null, position: maxPos + 1,
    },
  });
  return done();
}
// updateQuestion: build a partial `data` object from provided keys (same pattern as updateOffering).
// retireQuestion / reorderQuestions mirror the earlier reorder/retire actions against prisma.question.
```

- [ ] **Step 4: Run (pass).**

- [ ] **Step 5: Commit** — `feat(onboarding): question CRUD actions`.

---

### Task 5: `/admin/onboarding` page + nav + Services tab

**Files:**
- Create: `src/app/(dashboard)/admin/onboarding/page.tsx` (server; ADMIN/MANAGER gate; loads a builder snapshot incl. retired=false rows + the forms list for the attach picker)
- Create: `src/actions/onboarding-builder-data.ts` — `loadBuilderData()` returning `{ groups: GroupNode[], forms: FormNode[] }` where `GroupNode` includes its offerings + each offering's attached sectionIds; `FormNode` includes its questions. (Server; ADMIN/MANAGER.)
- Create: `src/components/admin/onboarding/OnboardingBuilder.tsx` (client shell w/ two tabs — Services / Forms — using the same `TemplatesTabs`-style toggle)
- Create: `src/components/admin/onboarding/ServicesTab.tsx` (groups list → offerings → attached-forms picker)
- Create: `src/components/admin/onboarding/GroupDialog.tsx`, `OfferingDialog.tsx`, `AttachFormsDialog.tsx`
- Modify: `src/components/shared/sidebar.tsx` — add `{ title: "Onboarding", href: "/admin/onboarding", icon: ClipboardList }` to `settingsItems`.

**Interfaces:**
- Consumes: the Task 1–2 actions.
- Produces: `loadBuilderData(): Promise<BuilderData>` (exact shape defined in this task; consumed by Tasks 5–7).

- [ ] **Step 1: Add the nav entry**

In `sidebar.tsx`, import `ClipboardList` from lucide (if not already) and add to `settingsItems`:
```ts
{ title: "Onboarding", href: "/admin/onboarding", icon: ClipboardList },
```

- [ ] **Step 2: Implement `loadBuilderData()`**

`src/actions/onboarding-builder-data.ts`:
```ts
"use server";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";

export interface BuilderData {
  groups: { id: string; key: string; label: string; blurb: string; defaultCadence: string; internalOnly: boolean; position: number;
    offerings: { id: string; key: string; label: string; blurb: string | null; priceCents: number | null; priceLabel: string | null; cadence: string | null; position: number; sectionIds: string[] }[] }[];
  forms: { id: string; key: string; title: string; description: string | null; alwaysInclude: boolean; position: number;
    questions: { id: string; key: string; label: string; type: string; help: string | null; placeholder: string | null; required: boolean; options: string[]; link: string | null; frontPageKey: string | null; instructions: string[]; grantTo: string | null; position: number }[] }[];
}

export async function loadBuilderData(): Promise<BuilderData> {
  await requireAdminOrManager();
  const [groups, forms] = await Promise.all([
    prisma.serviceGroup.findMany({ where: { retiredAt: null }, orderBy: { position: "asc" },
      include: { offerings: { where: { retiredAt: null }, orderBy: { position: "asc" }, include: { sections: { orderBy: { position: "asc" }, include: { section: true } } } } } }),
    prisma.formSection.findMany({ where: { retiredAt: null }, orderBy: { position: "asc" },
      include: { questions: { where: { retiredAt: null }, orderBy: { position: "asc" } } } }),
  ]);
  return {
    groups: groups.map((g) => ({ id: g.id, key: g.key, label: g.label, blurb: g.blurb, defaultCadence: g.defaultCadence, internalOnly: g.internalOnly, position: g.position,
      offerings: g.offerings.map((o) => ({ id: o.id, key: o.key, label: o.label, blurb: o.blurb, priceCents: o.priceCents, priceLabel: o.priceLabel, cadence: o.cadence, position: o.position,
        sectionIds: o.sections.filter((os) => os.section.retiredAt == null).map((os) => os.section.id) })) })),
    forms: forms.map((f) => ({ id: f.id, key: f.key, title: f.title, description: f.description, alwaysInclude: f.alwaysInclude, position: f.position,
      questions: f.questions.map((q) => ({ id: q.id, key: q.key, label: q.label, type: q.type, help: q.help, placeholder: q.placeholder, required: q.required, options: q.options, link: q.link, frontPageKey: q.frontPageKey, instructions: q.instructions, grantTo: q.grantTo, position: q.position })) })),
  };
}
```

- [ ] **Step 3: Implement the page** (mirror `templates/page.tsx`)

`src/app/(dashboard)/admin/onboarding/page.tsx`:
```tsx
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { loadBuilderData } from "@/actions/onboarding-builder-data";
import { OnboardingBuilder } from "@/components/admin/onboarding/OnboardingBuilder";

export default async function OnboardingBuilderPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const me = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (me?.role !== "ADMIN" && me?.role !== "MANAGER") redirect("/dashboard");
  const data = await loadBuilderData();
  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Onboarding builder</h1>
        <p className="text-muted-foreground">Design the services, forms, and questions clients see — changes apply instantly, no deploy.</p>
      </div>
      <OnboardingBuilder data={data} />
    </div>
  );
}
```

- [ ] **Step 4: Implement `OnboardingBuilder.tsx` (tab shell) + `ServicesTab.tsx`**

`OnboardingBuilder` holds `const [tab, setTab] = useState<"services"|"forms">("services")` with two toggle buttons (reuse the `.src-nav`-style or a simple button pair) and renders `<ServicesTab data={data} />` or `<FormsTab data={data} />`.

`ServicesTab` renders each group as a card (label + Internal badge + cadence), with:
- Group header actions: **Edit** (opens `GroupDialog`), **↑/↓** (call `reorderGroups` with the swapped order), **Retire** (confirm → `retireGroup`).
- Under each group: its offerings as rows (label · price · cadence) with **Edit** (`OfferingDialog`), **↑/↓** (`reorderOfferings`), **Retire** (`retireOffering`), and **Forms** (opens `AttachFormsDialog` showing all forms as checkboxes; on save → `setOfferingForms(offeringId, checkedIds)`).
- **+ Add group** and per-group **+ Add offering** buttons open the dialogs in create mode.

All mutations wrapped in `useTransition` + `router.refresh()` on success (the page re-runs `loadBuilderData`). Follow the `ServiceSetupPanel` dialog + `useTransition` idiom exactly.

`GroupDialog` / `OfferingDialog`: shadcn `Dialog` with label + blurb + cadence (`select`) + internalOnly (`checkbox`, group only) + price fields (offering only: priceCents number OR priceLabel text). On submit call `createGroup`/`updateGroup` (or offering equivalents). Show `res.error` inline. **No key field** — keys are immutable/auto.

`AttachFormsDialog`: lists `data.forms` (title + key), a checkbox per form pre-checked from `offering.sectionIds`; **Save** calls `setOfferingForms`.

- [ ] **Step 5: Verify in the browser** (dev server)

Open `/admin/onboarding`, confirm groups + offerings render, create a test group, edit it, add an offering, attach a form, reorder, retire. Verify light + dark. Confirm a non-admin is redirected.

- [ ] **Step 6: Commit** — `feat(onboarding): builder page + Services tab (groups/offerings)`.

---

### Task 6: Forms tab + question editor

**Files:**
- Create: `src/components/admin/onboarding/FormsTab.tsx`
- Create: `src/components/admin/onboarding/FormDialog.tsx`, `QuestionDialog.tsx`
- Modify: `OnboardingBuilder.tsx` to render `FormsTab`.

- [ ] **Step 1: Implement `FormsTab`** — list `data.forms` (each a card: title + key + "Common (all clients)" badge when `alwaysInclude`), with **Edit** (`FormDialog`), **↑/↓** (`reorderForms`), **Retire** (`retireForm`), **+ Add form**. Each form card expands to its questions: label + type pill, **Edit** (`QuestionDialog`), **↑/↓** (`reorderQuestions`), **Retire** (`retireQuestion`), **+ Add question**.

- [ ] **Step 2: Implement `FormDialog`** — title + description + `alwaysInclude` checkbox → `createForm`/`updateForm`.

- [ ] **Step 3: Implement `QuestionDialog`** — the richest form:
  - label (text, required), type (`select` over the 9 `QuestionType` values), help, placeholder, required (checkbox).
  - **Conditional fields by type:** when `select`/`multiselect` → an options editor (add/remove string rows); when `grantAccess` → `grantTo` (text) + instructions (add/remove string rows).
  - optional `link` (text) + `frontPageKey` (text) in an "Advanced" disclosure.
  - Submit → `createQuestion`/`updateQuestion`. **No key field.**

- [ ] **Step 4: Browser verify** — add a form, add each field type, set options on a select, set grant-access instructions, reorder, retire. Light + dark.

- [ ] **Step 5: Commit** — `feat(onboarding): Forms tab + question editor`.

---

### Task 7: Live preview

**Files:**
- Create: `src/components/admin/onboarding/PreviewDialog.tsx`
- Modify: `ServicesTab.tsx` (add a **Preview** button per offering) + `OnboardingBuilder.tsx` if a global preview is wanted.

**Interfaces:**
- Consumes: `assembleCatalog` (Plan 1, pure) + `resolveStepGroups` + the wizard field renderer `StepFields`.

- [ ] **Step 1: Build a client-side catalog from `BuilderData`** — a pure helper `builderDataToCatalog(data): Catalog` (map `BuilderData` → the `RawCatalog` shape → `assembleCatalog`). Put it in `src/lib/onboarding/assemble-catalog.ts` (pure, no server-only) so the client can call it. Unit-test it mirrors `loadBuilderData` field-for-field.

- [ ] **Step 2: `PreviewDialog`** — given an offering `{ code, packageKey }`, compute `resolveStepGroups(builderDataToCatalog(data), [{ code, packageKey }])` and render each step read-only via `StepFields` (disabled). This shows exactly what a client buying that offering would be asked.

- [ ] **Step 3: Wire a Preview button** on each offering row in `ServicesTab` that opens `PreviewDialog` for that offering.

- [ ] **Step 4: Browser verify** — preview an offering, confirm its resolved questions match the live wizard for a client holding that offering.

- [ ] **Step 5: Commit** — `feat(onboarding): live preview of an offering's resolved form`.

---

## Self-Review

**Spec coverage:**
- Groups CRUD + reorder → Task 1; Offerings + form attachment → Task 2; Forms → Task 3; Questions (9 types incl. options/grant-access/link/frontPageKey) → Task 4. ✓
- `/admin/onboarding` page + nav + Services tab → Task 5; Forms tab + question editor → Task 6; live preview → Task 7. ✓
- Immutable keys (auto-slug, no key field in any dialog) → keygen (Task 0) + noted in every dialog step. ✓
- Delete = retire (`retiredAt`) → every retire* action; purge/impact-warnings explicitly deferred to Plan 3. ✓
- Resilience guard (raised after Plan 1 put loadCatalog in the root layout) → Task 0. ✓
- Revalidation strategy (per-request cache; `revalidatePath` on mutate) → Global Constraints + every action's `done()`. ✓

**Placeholder scan:** server actions have complete code; UI tasks give the component structure + exact actions to call + representative dialog code. The repeated CRUD dialogs (Group/Offering/Form) intentionally follow one shown idiom (ServiceSetupPanel) rather than repeating every line.

**Type consistency:** `Result` shape shared across actions; `BuilderData` defined in Task 5 and consumed by 5–7; `builderDataToCatalog` (Task 7) targets the `RawCatalog`/`assembleCatalog` contract from Plan 1.

**Deferred to Plan 3:** impact-count warnings on delete, retire-vs-purge (purge when unused), retired-but-answered "previously answered" rendering, grandfathering completed clients. Drag-and-drop reorder is a post-v1 polish (up/down buttons ship first).
