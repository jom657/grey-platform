# Dynamic Onboarding — Plan 1: Data Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the hardcoded onboarding catalog into DB tables and make a cached `loadCatalog()` + pure resolvers the single source of truth, with zero change to client-facing behavior.

**Architecture:** Five new Prisma tables (`ServiceGroup`, `Offering`, `FormSection`, `Question`, `OfferingSection`) hold what `src/lib/onboarding/catalog.ts` constants hold today. A one-time seed transforms the existing constants into rows using **identical keys**, so `OnboardingStepState` / `ClientService` / `ServicePackageConfig` (all key-referencing) need no data migration. The constants relocate to `catalog-seed.ts` (bootstrap source for fresh DBs); `catalog.ts` keeps only types + pure resolvers, which gain a `catalog` argument. `ServiceCode` flips from a Prisma enum to a string group-key.

**Tech Stack:** Next.js 16, React 19, Prisma 7 + PostgreSQL, TypeScript strict, Jest.

## Global Constraints

- **Prisma migrations:** `prisma migrate dev` is interactive-only and fails in this environment — generate with `npx prisma migrate dev --create-only --name <name>` then apply with `npx prisma migrate deploy`. Shadow DB is `SHADOW_DATABASE_URL` (`mm_shadow`).
- **Shared DB:** dev and prod share one PostgreSQL. Every migration must be **value-preserving and idempotent**. The seed uses `upsert` keyed on stable keys.
- **Immutable keys:** every `key` column is generated once and never changed. Seed keys are copied verbatim from the current constants.
- **Generated client path:** Prisma client is generated to `src/generated/prisma/` — import from `@prisma/client` as the codebase already does.
- **Commit trailer:** end every commit message with `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **No push:** commit locally only; never push without explicit approval.

---

### Task 1: Add catalog tables + QuestionType enum (additive migration)

**Files:**
- Modify: `prisma/schema.prisma` (add 5 models + 1 enum; leave `ServiceCode` enum and `ClientService`/`ServicePackageConfig` untouched for now)
- Create: `prisma/migrations/<ts>_add_onboarding_catalog_tables/migration.sql` (via `--create-only`)

**Interfaces:**
- Produces: Prisma models `ServiceGroup`, `Offering`, `FormSection`, `Question`, `OfferingSection`; enum `QuestionType`.

- [ ] **Step 1: Add the enum + models to `prisma/schema.prisma`**

Append near the other onboarding models:

```prisma
enum QuestionType {
  text
  textarea
  url
  select
  multiselect
  boolean
  date
  file
  grantAccess // maps to the "grant-access" FieldType string
}

model ServiceGroup {
  id             String        @id @default(cuid())
  key            String        @unique // immutable; e.g. "SEO", "PACKAGES"
  label          String
  blurb          String        @default("")
  defaultCadence BillingCadence @default(MONTHLY)
  internalOnly   Boolean       @default(false)
  position       Int           @default(0)
  retiredAt      DateTime?
  createdAt      DateTime      @default(now())
  updatedAt      DateTime      @updatedAt
  offerings      Offering[]
}

model Offering {
  id          String         @id @default(cuid())
  groupId     String
  key         String // immutable; unique within group
  label       String
  blurb       String?
  priceCents  Int?
  priceLabel  String?
  cadence     BillingCadence? // null → group default
  position    Int            @default(0)
  retiredAt   DateTime?
  createdAt   DateTime       @default(now())
  updatedAt   DateTime       @updatedAt
  group       ServiceGroup   @relation(fields: [groupId], references: [id], onDelete: Cascade)
  sections    OfferingSection[]
  @@unique([groupId, key])
}

model FormSection {
  id            String     @id @default(cuid())
  key           String     @unique // immutable; matches today's StepDef.key
  title         String
  description   String?
  alwaysInclude Boolean    @default(false) // the COMMON/General block
  position      Int        @default(0)
  retiredAt     DateTime?
  createdAt     DateTime   @default(now())
  updatedAt     DateTime   @updatedAt
  questions     Question[]
  offerings     OfferingSection[]
}

model Question {
  id           String       @id @default(cuid())
  sectionId    String
  key          String // immutable; matches today's FieldDef.key
  label        String
  type         QuestionType
  help         String?
  placeholder  String?
  required     Boolean      @default(false)
  options      String[]     @default([])
  link         String?
  frontPageKey String?
  instructions String[]     @default([]) // grant-access only
  grantTo      String?      // grant-access only
  position     Int          @default(0)
  retiredAt    DateTime?
  createdAt    DateTime     @default(now())
  updatedAt    DateTime     @updatedAt
  section      FormSection  @relation(fields: [sectionId], references: [id], onDelete: Cascade)
  @@unique([sectionId, key])
}

// A BillingCadence enum already exists in the codebase? If NOT, add it here.
// The current catalog uses a TS union "MONTHLY" | "ONE_TIME" (BillingCadence),
// NOT a Prisma enum. Add the Prisma enum so the columns above type-check:
enum BillingCadence {
  MONTHLY
  ONE_TIME
}

model OfferingSection {
  id         String      @id @default(cuid())
  offeringId String
  sectionId  String
  position   Int         @default(0)
  offering   Offering    @relation(fields: [offeringId], references: [id], onDelete: Cascade)
  section    FormSection @relation(fields: [sectionId], references: [id], onDelete: Cascade)
  @@unique([offeringId, sectionId])
}
```

> NOTE: If a `BillingCadence` Prisma enum already exists in the schema, do NOT redeclare it — remove the enum block above and reuse the existing one. Verify with a grep before generating.

- [ ] **Step 2: Verify whether `BillingCadence` enum already exists**

Run: `grep -n "enum BillingCadence" prisma/schema.prisma`
Expected: If it prints a line, delete the duplicate enum block added in Step 1. If empty, keep it.

- [ ] **Step 3: Generate the migration (create-only, do not apply yet)**

Run: `npx prisma migrate dev --create-only --name add_onboarding_catalog_tables`
Expected: a new folder under `prisma/migrations/` containing `migration.sql` with `CREATE TABLE` for the five tables + `CREATE TYPE "QuestionType"`. No data-loss statements (purely additive).

- [ ] **Step 4: Apply the migration**

Run: `npx prisma migrate deploy`
Expected: `Applying migration ...add_onboarding_catalog_tables` then "All migrations have been applied." 

- [ ] **Step 5: Regenerate the client + typecheck**

Run: `npx prisma generate && npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(onboarding): add DB tables for dynamic catalog

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Catalog snapshot types + pure resolver refactor (still constant-backed)

Refactor the resolvers to operate on an explicit `Catalog` object *before* touching the DB, so the change is proven by the existing unit tests. A temporary `buildCatalogFromConstants()` assembles the snapshot from today's constants.

**Files:**
- Modify: `src/lib/onboarding/catalog.ts`
- Modify: `src/lib/onboarding/__tests__/catalog.test.ts`
- Modify: `src/lib/provisioning/section-complete.ts` + its test

**Interfaces:**
- Produces:
  - `interface Catalog { groups: CatalogGroup[]; offeringsByGroup: Record<string, CatalogOffering[]>; sectionsByKey: Record<string, CatalogSection>; commonSectionKeys: string[] }`
  - `interface CatalogGroup { key: string; label: string; blurb: string; defaultCadence: BillingCadence; internalOnly: boolean; position: number }`
  - `interface CatalogOffering { code: string; key: string; label: string; blurb?: string; priceCents: number | null; priceLabel?: string; cadence?: BillingCadence; position: number; sectionKeys: string[] }`
  - `interface CatalogSection extends StepDef { alwaysInclude: boolean; position: number }`
  - `buildCatalogFromConstants(): Catalog`
  - `resolveSteps(catalog: Catalog, selections: ServiceSelection[]): StepDef[]`
  - `resolveStepGroups(catalog: Catalog, selections: ServiceSelection[]): StepGroup[]`
  - `getPackages(catalog, code)`, `findPackage(catalog, code, key)`, `resolvePackageLabel(catalog, code, key)`, `offeringCadence(catalog, code, key)`, `formatServicePrice(catalog, code, key)` — all gain `catalog` as first arg.

- [ ] **Step 1: Update the failing tests to the new signatures**

In `src/lib/onboarding/__tests__/catalog.test.ts`, build a catalog once and pass it in. Replace the import + each call:

```ts
import {
  buildCatalogFromConstants,
  getPackages,
  resolvePackageLabel,
  formatServicePrice,
  resolveSteps,
  resolveStepGroups,
  SERVICE_ORDER,
} from "@/lib/onboarding/catalog";

const catalog = buildCatalogFromConstants();

// examples (apply the same catalog-first change to every call in the file):
expect(getPackages(catalog, "PACKAGES").map((p) => p.key)).toEqual([
  "foundation", "maps-domination", "omni-presence",
  "brand-foundation", "brand-story", "logo-design",
]);
expect(formatServicePrice(catalog, "PACKAGES", "foundation")).toBe("$397/mo");
expect(resolvePackageLabel(catalog, "SEO", "local-seo")).toBe("Local SEO");
const omni = resolveSteps(catalog, [{ code: "PACKAGES", packageKey: "omni-presence" }]).map((s) => s.key);
expect(omni).toContain("web-design-build");
```

- [ ] **Step 2: Run the tests to confirm they fail**

Run: `npx jest src/lib/onboarding/__tests__/catalog.test.ts`
Expected: FAIL — `resolveSteps` etc. now expect 2 args / `buildCatalogFromConstants` undefined.

- [ ] **Step 3: Add the Catalog types + `buildCatalogFromConstants` + refactor resolvers in `catalog.ts`**

Add above the resolvers (keep the existing `COMMON_STEPS` / `SERVICE_META` / `SERVICE_PACKAGES` / `SERVICE_STEPS` / `SERVICE_ORDER` constants in place for now):

```ts
export interface CatalogGroup {
  key: string;
  label: string;
  blurb: string;
  defaultCadence: BillingCadence;
  internalOnly: boolean;
  position: number;
}
export interface CatalogOffering {
  code: string;
  key: string;
  label: string;
  blurb?: string;
  priceCents: number | null;
  priceLabel?: string;
  cadence?: BillingCadence;
  position: number;
  sectionKeys: string[];
}
export interface CatalogSection extends StepDef {
  alwaysInclude: boolean;
  position: number;
}
export interface Catalog {
  groups: CatalogGroup[];
  offeringsByGroup: Record<string, CatalogOffering[]>;
  sectionsByKey: Record<string, CatalogSection>;
  commonSectionKeys: string[];
}

// Assemble the snapshot from the legacy constants. This is the bootstrap
// source for the seed (Task 3) and keeps behavior identical until the DB
// takes over (Task 4).
export function buildCatalogFromConstants(): Catalog {
  const sectionsByKey: Record<string, CatalogSection> = {};
  const registerSection = (s: StepDef, alwaysInclude: boolean, position: number) => {
    if (!sectionsByKey[s.key]) {
      sectionsByKey[s.key] = { ...s, alwaysInclude, position };
    }
  };

  COMMON_STEPS.forEach((s, i) => registerSection(s, true, i));

  const groups: CatalogGroup[] = SERVICE_ORDER.map((code, i) => ({
    key: code,
    label: SERVICE_META[code].label,
    blurb: SERVICE_META[code].blurb,
    defaultCadence: SERVICE_META[code].cadence,
    internalOnly: SERVICE_META[code].internalOnly === true,
    position: i,
  }));

  const offeringsByGroup: Record<string, CatalogOffering[]> = {};
  for (const code of SERVICE_ORDER) {
    // group-level SERVICE_STEPS (only WEB_OWEN is non-empty) attach to every
    // offering in that group, matching resolveSteps' old push order.
    const groupSteps = SERVICE_STEPS[code] ?? [];
    groupSteps.forEach((s, i) => registerSection(s, false, 1000 + i));

    offeringsByGroup[code] = (SERVICE_PACKAGES[code] ?? []).map((pkg, pi) => {
      const own = pkg.steps ?? [];
      own.forEach((s, i) => registerSection(s, false, 2000 + i));
      const sectionKeys: string[] = [];
      const seen = new Set<string>();
      for (const s of [...groupSteps, ...own]) {
        if (seen.has(s.key)) continue;
        seen.add(s.key);
        sectionKeys.push(s.key);
      }
      return {
        code,
        key: pkg.key,
        label: pkg.label,
        blurb: pkg.blurb,
        priceCents: pkg.priceCents,
        priceLabel: pkg.priceLabel,
        cadence: pkg.cadence,
        position: pi,
        sectionKeys,
      };
    });
  }

  return {
    groups,
    offeringsByGroup,
    sectionsByKey,
    commonSectionKeys: COMMON_STEPS.map((s) => s.key),
  };
}
```

Now rewrite the helpers + resolvers to take `catalog`:

```ts
export function getPackages(catalog: Catalog, code: string): CatalogOffering[] {
  return catalog.offeringsByGroup[code] ?? [];
}
export function findPackage(catalog: Catalog, code: string, key: string | null): CatalogOffering | null {
  if (!key) return null;
  return getPackages(catalog, code).find((p) => p.key === key) ?? null;
}
export function resolvePackageLabel(catalog: Catalog, code: string, key: string | null): string | null {
  return findPackage(catalog, code, key)?.label ?? null;
}
function groupByKey(catalog: Catalog, code: string): CatalogGroup | undefined {
  return catalog.groups.find((g) => g.key === code);
}
export function offeringCadence(catalog: Catalog, code: string, key: string | null): BillingCadence {
  return findPackage(catalog, code, key)?.cadence ?? groupByKey(catalog, code)?.defaultCadence ?? "MONTHLY";
}
export function formatServicePrice(catalog: Catalog, code: string, key: string | null): string {
  const pkg = findPackage(catalog, code, key);
  if (!pkg) return "";
  if (pkg.priceCents == null) return pkg.priceLabel ?? "";
  const dollars = (pkg.priceCents / 100).toLocaleString("en-US", {
    style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0,
  });
  return offeringCadence(catalog, code, key) === "MONTHLY" ? `${dollars}/mo` : dollars;
}

export function resolveSteps(catalog: Catalog, selections: ServiceSelection[]): StepDef[] {
  const seen = new Set<string>();
  const out: StepDef[] = [];
  const push = (key: string) => {
    if (seen.has(key)) return;
    const s = catalog.sectionsByKey[key];
    if (!s) return;
    seen.add(key);
    out.push(s);
  };
  catalog.commonSectionKeys.forEach(push);
  for (const g of catalog.groups) {
    const sels = selections.filter((s) => s.code === g.key);
    if (sels.length === 0) continue;
    for (const sel of sels) findPackage(catalog, g.key, sel.packageKey)?.sectionKeys.forEach(push);
  }
  return out;
}

export function resolveStepGroups(catalog: Catalog, selections: ServiceSelection[]): StepGroup[] {
  const seen = new Set<string>();
  const groups: StepGroup[] = [];
  const take = (keys: string[]): StepDef[] => {
    const picked: StepDef[] = [];
    for (const key of keys) {
      if (seen.has(key)) continue;
      const s = catalog.sectionsByKey[key];
      if (!s) continue;
      seen.add(key);
      picked.push(s);
    }
    return picked;
  };
  const common = take(catalog.commonSectionKeys);
  if (common.length) groups.push({ key: "common", label: "General", steps: common });
  for (const g of catalog.groups) {
    const sels = selections.filter((s) => s.code === g.key);
    if (sels.length === 0) continue;
    const keys = sels.flatMap((sel) => findPackage(catalog, g.key, sel.packageKey)?.sectionKeys ?? []);
    const steps = take(keys);
    if (steps.length) groups.push({ key: g.key, label: g.label, steps });
  }
  return groups;
}
```

Keep `serviceCadence`, `isInternalService` as thin catalog-based helpers OR leave the constant versions for now (still valid — constants remain). Do NOT delete the constants in this task.

- [ ] **Step 4: Run the catalog tests**

Run: `npx jest src/lib/onboarding/__tests__/catalog.test.ts`
Expected: PASS.

- [ ] **Step 5: Update `section-complete.ts` to take the catalog**

```ts
import type { Catalog, ServiceSelection } from "@/lib/onboarding/catalog";
import { resolveStepGroups } from "@/lib/onboarding/catalog";

export function sectionServiceToProvision(
  catalog: Catalog,
  stepKey: string,
  services: ServiceSelection[],
  isTerminal: (key: string) => boolean,
): string | null {
  const groups = resolveStepGroups(catalog, services);
  const group = groups.find((g) => g.steps.some((s) => s.key === stepKey));
  if (!group || group.key === "common") return null;
  return group.steps.every((s) => isTerminal(s.key)) ? group.key : null;
}
```

Update `src/lib/provisioning/__tests__/section-complete.test.ts` to build the catalog and pass it first:

```ts
import { buildCatalogFromConstants, resolveStepGroups } from "@/lib/onboarding/catalog";
const catalog = buildCatalogFromConstants();
const services = [{ code: "SEO", packageKey: "local-seo" }];
const seoGroup = resolveStepGroups(catalog, services).find((g) => g.key === "SEO")!;
// ...
expect(sectionServiceToProvision(catalog, last, services, (k) => terminal.has(k))).toBe("SEO");
```

- [ ] **Step 6: Run the section-complete tests**

Run: `npx jest src/lib/provisioning/__tests__/section-complete.test.ts`
Expected: PASS.

- [ ] **Step 7: Fix the `section-complete` caller**

Run: `grep -rn "sectionServiceToProvision" src/ --include=*.ts --include=*.tsx -l`
For each non-test caller (expected: the onboarding step-mutation action, e.g. `src/actions/onboarding.ts`), load the catalog and pass it: `const catalog = await loadCatalog()` is added in Task 5 — for now, temporarily pass `buildCatalogFromConstants()` so it compiles. Leave a `// TODO(Task 5): swap to loadCatalog()` marker.

- [ ] **Step 8: Typecheck**

Run: `npx tsc --noEmit`
Expected: errors ONLY in files that call the changed helpers with the old signature. Fix each by threading `buildCatalogFromConstants()` in temporarily (Task 5 replaces these with `loadCatalog()`). Do not touch client components yet — if a client component calls these directly, note the file for Task 5.

- [ ] **Step 9: Commit**

```bash
git add src/lib/onboarding/catalog.ts src/lib/onboarding/__tests__/catalog.test.ts src/lib/provisioning/section-complete.ts src/lib/provisioning/__tests__/section-complete.test.ts
git commit -m "refactor(onboarding): resolvers operate on an explicit Catalog snapshot

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 3: Seed the tables from the constants (idempotent)

**Files:**
- Create: `prisma/seed-onboarding-catalog.ts`
- Create: `src/lib/onboarding/__tests__/seed-parity.test.ts`

**Interfaces:**
- Consumes: `buildCatalogFromConstants()` (Task 2).
- Produces: `seedOnboardingCatalog(prisma): Promise<void>` — upserts every group/offering/section/question/offering-section by stable key.

- [ ] **Step 1: Write the parity test (fails first)**

`src/lib/onboarding/__tests__/seed-parity.test.ts`:

```ts
import { buildCatalogFromConstants } from "@/lib/onboarding/catalog";

it("every offering references only known section keys", () => {
  const c = buildCatalogFromConstants();
  const known = new Set(Object.keys(c.sectionsByKey));
  for (const list of Object.values(c.offeringsByGroup)) {
    for (const off of list) {
      for (const k of off.sectionKeys) expect(known.has(k)).toBe(true);
    }
  }
});

it("common section keys all resolve to alwaysInclude sections", () => {
  const c = buildCatalogFromConstants();
  for (const k of c.commonSectionKeys) {
    expect(c.sectionsByKey[k]?.alwaysInclude).toBe(true);
  }
});
```

- [ ] **Step 2: Run it**

Run: `npx jest src/lib/onboarding/__tests__/seed-parity.test.ts`
Expected: PASS (this asserts the snapshot is internally consistent before we persist it).

- [ ] **Step 3: Write the seed transform**

`prisma/seed-onboarding-catalog.ts`:

```ts
import { PrismaClient } from "@prisma/client";
import { buildCatalogFromConstants } from "../src/lib/onboarding/catalog";

const FIELD_TYPE_TO_ENUM: Record<string, string> = {
  text: "text", textarea: "textarea", url: "url", select: "select",
  multiselect: "multiselect", boolean: "boolean", date: "date",
  file: "file", "grant-access": "grantAccess",
};

export async function seedOnboardingCatalog(prisma: PrismaClient): Promise<void> {
  const c = buildCatalogFromConstants();

  // Sections + questions
  const sectionIdByKey: Record<string, string> = {};
  for (const key of Object.keys(c.sectionsByKey)) {
    const sec = c.sectionsByKey[key];
    const row = await prisma.formSection.upsert({
      where: { key },
      update: { title: sec.title, description: sec.description ?? null, alwaysInclude: sec.alwaysInclude, position: sec.position },
      create: { key, title: sec.title, description: sec.description ?? null, alwaysInclude: sec.alwaysInclude, position: sec.position },
    });
    sectionIdByKey[key] = row.id;
    for (let i = 0; i < sec.fields.length; i++) {
      const f = sec.fields[i];
      await prisma.question.upsert({
        where: { sectionId_key: { sectionId: row.id, key: f.key } },
        update: {
          label: f.label, type: FIELD_TYPE_TO_ENUM[f.type] as never, help: f.help ?? null,
          placeholder: f.placeholder ?? null, required: f.required ?? false,
          options: f.options ?? [], link: f.link ?? null, frontPageKey: null,
          instructions: f.instructions ?? [], grantTo: f.grantTo ?? null, position: i,
        },
        create: {
          sectionId: row.id, key: f.key, label: f.label, type: FIELD_TYPE_TO_ENUM[f.type] as never,
          help: f.help ?? null, placeholder: f.placeholder ?? null, required: f.required ?? false,
          options: f.options ?? [], link: f.link ?? null, frontPageKey: null,
          instructions: f.instructions ?? [], grantTo: f.grantTo ?? null, position: i,
        },
      });
    }
  }

  // Groups + offerings + offering→section links
  for (const g of c.groups) {
    const grp = await prisma.serviceGroup.upsert({
      where: { key: g.key },
      update: { label: g.label, blurb: g.blurb, defaultCadence: g.defaultCadence as never, internalOnly: g.internalOnly, position: g.position },
      create: { key: g.key, label: g.label, blurb: g.blurb, defaultCadence: g.defaultCadence as never, internalOnly: g.internalOnly, position: g.position },
    });
    for (const off of c.offeringsByGroup[g.key] ?? []) {
      const offering = await prisma.offering.upsert({
        where: { groupId_key: { groupId: grp.id, key: off.key } },
        update: { label: off.label, blurb: off.blurb ?? null, priceCents: off.priceCents, priceLabel: off.priceLabel ?? null, cadence: (off.cadence ?? null) as never, position: off.position },
        create: { groupId: grp.id, key: off.key, label: off.label, blurb: off.blurb ?? null, priceCents: off.priceCents, priceLabel: off.priceLabel ?? null, cadence: (off.cadence ?? null) as never, position: off.position },
      });
      for (let i = 0; i < off.sectionKeys.length; i++) {
        const sectionId = sectionIdByKey[off.sectionKeys[i]];
        await prisma.offeringSection.upsert({
          where: { offeringId_sectionId: { offeringId: offering.id, sectionId } },
          update: { position: i },
          create: { offeringId: offering.id, sectionId, position: i },
        });
      }
    }
  }
}

// Allow `npx tsx prisma/seed-onboarding-catalog.ts`
if (require.main === module) {
  const prisma = new PrismaClient();
  seedOnboardingCatalog(prisma)
    .then(() => console.log("onboarding catalog seeded"))
    .catch((e) => { console.error(e); process.exit(1); })
    .finally(() => prisma.$disconnect());
}
```

- [ ] **Step 4: Run the seed against the shared DB**

Run: `npx tsx prisma/seed-onboarding-catalog.ts`
Expected: prints "onboarding catalog seeded", no error.

- [ ] **Step 5: Verify row counts match the constants**

Run:
```bash
npx tsx -e "import {PrismaClient} from '@prisma/client'; import {buildCatalogFromConstants} from './src/lib/onboarding/catalog'; const p=new PrismaClient(); (async()=>{const c=buildCatalogFromConstants(); const g=await p.serviceGroup.count(); const o=await p.offering.count(); const s=await p.formSection.count(); console.log({groups:g, expectGroups:c.groups.length, offerings:o, expectOfferings:Object.values(c.offeringsByGroup).flat().length, sections:s, expectSections:Object.keys(c.sectionsByKey).length}); await p.\$disconnect();})()"
```
Expected: `groups === expectGroups`, `offerings === expectOfferings`, `sections === expectSections`.

- [ ] **Step 6: Commit**

```bash
git add prisma/seed-onboarding-catalog.ts src/lib/onboarding/__tests__/seed-parity.test.ts
git commit -m "feat(onboarding): idempotent seed of catalog tables from constants

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 4: `loadCatalog()` reads the DB (cached)

**Files:**
- Create: `src/lib/onboarding/load-catalog.ts`
- Create: `src/lib/onboarding/__tests__/load-catalog.test.ts`

**Interfaces:**
- Consumes: the five tables; `Catalog` type (Task 2).
- Produces: `loadCatalog(): Promise<Catalog>` (active rows only, `retiredAt IS NULL`), cached under tag `"onboarding-catalog"`; `revalidateOnboardingCatalog(): void` calling `revalidateTag("onboarding-catalog")`; `assembleCatalog(rows): Catalog` (pure, testable).

- [ ] **Step 1: Write the assemble test (pure, no DB)**

`src/lib/onboarding/__tests__/load-catalog.test.ts`:

```ts
import { assembleCatalog } from "@/lib/onboarding/load-catalog";

it("assembles groups/offerings/sections ordered by position", () => {
  const catalog = assembleCatalog({
    groups: [{ key: "SEO", label: "SEO", blurb: "", defaultCadence: "MONTHLY", internalOnly: false, position: 0 }],
    sections: [{ key: "s1", title: "S1", description: null, alwaysInclude: true, position: 0,
      questions: [{ key: "q1", label: "Q1", type: "text", help: null, placeholder: null, required: false, options: [], link: null, frontPageKey: null, instructions: [], grantTo: null, position: 0 }] }],
    offerings: [{ code: "SEO", key: "local-seo", label: "Local SEO", blurb: null, priceCents: null, priceLabel: "Custom", cadence: null, position: 0, sectionKeys: ["s1"] }],
    commonSectionKeys: ["s1"],
  });
  expect(catalog.groups[0].key).toBe("SEO");
  expect(catalog.offeringsByGroup["SEO"][0].sectionKeys).toEqual(["s1"]);
  expect(catalog.sectionsByKey["s1"].fields[0].key).toBe("q1");
});
```

- [ ] **Step 2: Run it (fails — module missing)**

Run: `npx jest src/lib/onboarding/__tests__/load-catalog.test.ts`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Implement `load-catalog.ts`**

```ts
import "server-only";
import { unstable_cache, revalidateTag } from "next/cache";
import prisma from "@/lib/prisma";
import type { Catalog, CatalogSection, FieldType } from "@/lib/onboarding/catalog";

const CACHE_TAG = "onboarding-catalog";
const ENUM_TO_FIELD_TYPE: Record<string, FieldType> = {
  text: "text", textarea: "textarea", url: "url", select: "select",
  multiselect: "multiselect", boolean: "boolean", date: "date", file: "file", grantAccess: "grant-access",
};

// Shape passed to the pure assembler — a plain projection of the DB rows.
export interface RawCatalog {
  groups: { key: string; label: string; blurb: string; defaultCadence: "MONTHLY" | "ONE_TIME"; internalOnly: boolean; position: number }[];
  sections: {
    key: string; title: string; description: string | null; alwaysInclude: boolean; position: number;
    questions: { key: string; label: string; type: string; help: string | null; placeholder: string | null; required: boolean; options: string[]; link: string | null; frontPageKey: string | null; instructions: string[]; grantTo: string | null; position: number }[];
  }[];
  offerings: { code: string; key: string; label: string; blurb: string | null; priceCents: number | null; priceLabel: string | null; cadence: "MONTHLY" | "ONE_TIME" | null; position: number; sectionKeys: string[] }[];
  commonSectionKeys: string[];
}

export function assembleCatalog(raw: RawCatalog): Catalog {
  const sectionsByKey: Record<string, CatalogSection> = {};
  for (const s of raw.sections) {
    sectionsByKey[s.key] = {
      key: s.key, title: s.title, description: s.description ?? undefined,
      alwaysInclude: s.alwaysInclude, position: s.position,
      fields: [...s.questions].sort((a, b) => a.position - b.position).map((q) => ({
        key: q.key, label: q.label, type: ENUM_TO_FIELD_TYPE[q.type] ?? "text",
        placeholder: q.placeholder ?? undefined, help: q.help ?? undefined,
        required: q.required, options: q.options.length ? q.options : undefined,
        instructions: q.instructions.length ? q.instructions : undefined,
        grantTo: q.grantTo ?? undefined, link: q.link ?? undefined,
      })),
    };
  }
  const offeringsByGroup: Record<string, Catalog["offeringsByGroup"][string]> = {};
  for (const o of [...raw.offerings].sort((a, b) => a.position - b.position)) {
    (offeringsByGroup[o.code] ??= []).push({
      code: o.code, key: o.key, label: o.label, blurb: o.blurb ?? undefined,
      priceCents: o.priceCents, priceLabel: o.priceLabel ?? undefined,
      cadence: o.cadence ?? undefined, position: o.position, sectionKeys: o.sectionKeys,
    });
  }
  return {
    groups: [...raw.groups].sort((a, b) => a.position - b.position),
    offeringsByGroup,
    sectionsByKey,
    commonSectionKeys: raw.commonSectionKeys,
  };
}

async function readCatalog(): Promise<Catalog> {
  const [groups, sections, offerings] = await Promise.all([
    prisma.serviceGroup.findMany({ where: { retiredAt: null } }),
    prisma.formSection.findMany({ where: { retiredAt: null }, include: { questions: { where: { retiredAt: null } } } }),
    prisma.offering.findMany({ where: { retiredAt: null }, include: { sections: { include: { section: true } } } }),
  ]);
  const raw: RawCatalog = {
    groups: groups.map((g) => ({ key: g.key, label: g.label, blurb: g.blurb, defaultCadence: g.defaultCadence as "MONTHLY" | "ONE_TIME", internalOnly: g.internalOnly, position: g.position })),
    sections: sections.map((s) => ({ key: s.key, title: s.title, description: s.description, alwaysInclude: s.alwaysInclude, position: s.position,
      questions: s.questions.map((q) => ({ key: q.key, label: q.label, type: q.type as string, help: q.help, placeholder: q.placeholder, required: q.required, options: q.options, link: q.link, frontPageKey: q.frontPageKey, instructions: q.instructions, grantTo: q.grantTo, position: q.position })) })),
    offerings: offerings.map((o) => ({ code: groups.find((g) => g.id === o.groupId)?.key ?? "", key: o.key, label: o.label, blurb: o.blurb, priceCents: o.priceCents, priceLabel: o.priceLabel, cadence: o.cadence as "MONTHLY" | "ONE_TIME" | null, position: o.position,
      sectionKeys: [...o.sections].sort((a, b) => a.position - b.position).filter((os) => os.section.retiredAt == null).map((os) => os.section.key) })),
    commonSectionKeys: sections.filter((s) => s.alwaysInclude).sort((a, b) => a.position - b.position).map((s) => s.key),
  };
  return assembleCatalog(raw);
}

export const loadCatalog = unstable_cache(readCatalog, ["onboarding-catalog"], { tags: [CACHE_TAG] });

export function revalidateOnboardingCatalog(): void {
  revalidateTag(CACHE_TAG);
}
```

- [ ] **Step 4: Run the assemble test**

Run: `npx jest src/lib/onboarding/__tests__/load-catalog.test.ts`
Expected: PASS.

- [ ] **Step 5: Smoke-test `loadCatalog` against the seeded DB matches the constants**

Run:
```bash
npx tsx -e "import {loadCatalog} from './src/lib/onboarding/load-catalog'; import {buildCatalogFromConstants, resolveSteps} from './src/lib/onboarding/catalog'; (async()=>{const db=await loadCatalog(); const co=buildCatalogFromConstants(); const sel=[{code:'PACKAGES',packageKey:'omni-presence'}]; const a=resolveSteps(db,sel).map(s=>s.key).join(','); const b=resolveSteps(co,sel).map(s=>s.key).join(','); console.log('match', a===b); if(a!==b){console.log('DB',a);console.log('CONST',b);} process.exit(a===b?0:1);})()"
```
Expected: `match true`.

- [ ] **Step 6: Commit**

```bash
git add src/lib/onboarding/load-catalog.ts src/lib/onboarding/__tests__/load-catalog.test.ts
git commit -m "feat(onboarding): loadCatalog reads catalog from DB (cached)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 5: Point every server-side caller at `loadCatalog()`

Replace the temporary `buildCatalogFromConstants()` calls (and any remaining old-signature calls) with `await loadCatalog()`, and move client-side direct catalog calls to server-provided data.

**Files (discover exact set with grep, expected list below):**
- Modify: `src/actions/onboarding.ts`, `src/actions/service-config.ts`, `src/actions/clients.ts`
- Modify: `src/lib/onboarding/services.ts` (`parseServiceSelections` validates against a passed catalog)
- Modify: `src/lib/onboarding/forms.ts`
- Modify: API routes under `src/app/api/**/overview/route.ts`, `src/app/api/ext/projects/route.ts`
- Modify (client → server-provided data): `src/components/project/create-project-modal.tsx`, `src/components/project/project-services-panel.tsx`, `src/components/dashboard/AddServiceDialog.tsx`, `src/components/project/projects-table.tsx`, `src/components/templates/service-setup/ServiceSetupPanel.tsx`, `src/components/project/project-forms-tab.tsx`

**Interfaces:**
- Consumes: `loadCatalog()` (Task 4), the catalog-arg resolvers (Task 2).
- Produces: no new signatures — callers become async where needed; client components receive `catalog`-derived data (labels, cadence, price strings, resolved offerings) as props/action results instead of importing catalog helpers.

- [ ] **Step 1: Enumerate the callers**

Run: `grep -rn "resolveStepGroups\|resolveSteps\|formatServicePrice\|resolvePackageLabel\|offeringCadence\|getPackages\|findPackage\|SERVICE_META\|SERVICE_PACKAGES\|SERVICE_ORDER\|buildCatalogFromConstants" src/ --include=*.ts --include=*.tsx`
Expected: the file list above. Work through each.

- [ ] **Step 2: Server actions / API routes — thread `loadCatalog()`**

Pattern for each server-side call site:

```ts
import { loadCatalog, resolveStepGroups /* or the helper used */ } from "@/lib/onboarding/load-catalog";
// ^ resolvers still come from "@/lib/onboarding/catalog"; only loadCatalog is new.
const catalog = await loadCatalog();
const groups = resolveStepGroups(catalog, selections);
// formatServicePrice(catalog, code, key), resolvePackageLabel(catalog, code, key), etc.
```

For `parseServiceSelections` in `src/lib/onboarding/services.ts`, change its signature to accept the catalog and validate offering keys against `catalog.offeringsByGroup`:

```ts
export function parseServiceSelections(catalog: Catalog, raw: unknown): { valid: ServiceSelection[]; invalid: string[] } { /* same logic, validate code against catalog.groups and packageKey against getPackages(catalog, code) */ }
```
Update `src/lib/onboarding/__tests__/services.test.ts` to build the catalog (`buildCatalogFromConstants()`) and pass it first.

- [ ] **Step 3: Client components — consume server-provided data**

For each client component in the list that currently imports catalog helpers directly: remove the import; instead read the already-server-computed fields. `loadServices` / `loadServiceDetails` (in `src/actions/onboarding.ts`) already return `ServicePlanItem` with `groupLabel`, `label`, `cadence`, `priceDisplay` — extend those return types if a component still needs a value it computed locally (e.g. the create-project modal's offering list should come from a `loadServiceCatalogForPicker()` action returning `{ groups: {key,label}[], offerings: {code,key,label,cadence,priceDisplay}[] }`). Add that action in `src/actions/onboarding.ts`:

```ts
export async function loadServiceCatalogForPicker() {
  const catalog = await loadCatalog();
  return {
    groups: catalog.groups.filter((g) => !g.internalOnly).map((g) => ({ key: g.key, label: g.label })),
    offerings: catalog.groups.filter((g) => !g.internalOnly).flatMap((g) =>
      getPackages(catalog, g.key).map((o) => ({ code: g.key, key: o.key, label: o.label, cadence: offeringCadence(catalog, g.key, o.key), priceDisplay: formatServicePrice(catalog, g.key, o.key) }))),
  };
}
```
Wire the create-project modal + AddServiceDialog + project-services-panel to fetch/receive this instead of importing the constants.

- [ ] **Step 4: Typecheck + full test run**

Run: `npx tsc --noEmit && npx jest`
Expected: no type errors; all suites pass. Fix any missed call site by threading the catalog.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "refactor(onboarding): all callers resolve via loadCatalog()

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 6: Flip `ServiceCode` enum → string

**Files:**
- Modify: `prisma/schema.prisma` (`ClientService.code`, `ServicePackageConfig.code` → `String`; drop `enum ServiceCode`)
- Create: `prisma/migrations/<ts>_servicecode_to_string/migration.sql` (via `--create-only`; verify it uses `USING code::text`)
- Modify: `src/lib/onboarding/catalog.ts` (`export type ServiceCode = string`)
- Modify: ~19 files importing `ServiceCode` from `@prisma/client`

**Interfaces:**
- Produces: `ServiceCode` is now `string` everywhere via `@/lib/onboarding/catalog`.

- [ ] **Step 1: Change the two columns + remove the enum in `schema.prisma`**

Set `code String` on both `ClientService` and `ServicePackageConfig`. Delete the `enum ServiceCode { ... }` block.

- [ ] **Step 2: Generate the migration (create-only) and inspect it**

Run: `npx prisma migrate dev --create-only --name servicecode_to_string`
Then open the generated `migration.sql`. Confirm the column alters read like `ALTER TABLE "ClientService" ALTER COLUMN "code" SET DATA TYPE TEXT USING "code"::text;` (value-preserving) and the enum is dropped **after** both alters. If Prisma emitted a drop-and-recreate that would null the data, hand-edit to the `USING ... ::text` form.

- [ ] **Step 3: Apply + regenerate**

Run: `npx prisma migrate deploy && npx prisma generate`
Expected: applied cleanly; existing `code` values unchanged (still `"SEO"`, `"PACKAGES"`, …).

- [ ] **Step 4: Verify no row lost its code**

Run: `npx tsx -e "import {PrismaClient} from '@prisma/client'; const p=new PrismaClient(); (async()=>{const rows=await p.clientService.groupBy({by:['code'],_count:true}); console.log(rows); await p.\$disconnect();})()"`
Expected: same code→count distribution as before the migration (19 rows across the known codes).

- [ ] **Step 5: Add the type alias + swap imports**

In `catalog.ts` add `export type ServiceCode = string;` (remove the `import { ServiceCode } from "@prisma/client"` line and any enum-value usage like `ServiceCode.PACKAGES` → the string `"PACKAGES"`; `SERVICE_ORDER` becomes `string[]`).

Run: `grep -rln "ServiceCode } from \"@prisma/client\"\|ServiceCode, } from \"@prisma/client\"\|, ServiceCode\b" src/`
For each file, change the import so `ServiceCode` comes from `@/lib/onboarding/catalog` instead of `@prisma/client`. Replace any `ServiceCode.XXX` enum-member access with the string literal `"XXX"`.

- [ ] **Step 6: Typecheck + tests**

Run: `npx tsc --noEmit && npx jest`
Expected: green. Fix residual enum-member usages.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "refactor(onboarding): ServiceCode enum -> string group key

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 7: Relocate constants to `catalog-seed.ts`; `catalog.ts` is types + resolvers only

**Files:**
- Create: `src/lib/onboarding/catalog-seed.ts` (the constant data + `buildCatalogFromConstants`)
- Modify: `src/lib/onboarding/catalog.ts` (keep types, resolvers, helpers; re-export nothing constant)
- Modify: `prisma/seed-onboarding-catalog.ts` import path
- Modify: the two test files that import `buildCatalogFromConstants`

**Interfaces:**
- Produces: `buildCatalogFromConstants()` now lives in `@/lib/onboarding/catalog-seed`; runtime code never imports it.

- [ ] **Step 1: Move the constant blocks**

Cut `COMMON_STEPS`, `SEARCH_CONSOLE_ACCESS`, all `*_STEP(S)` consts, `SERVICE_META`, `SERVICE_STEPS`, `SERVICE_PACKAGES`, `SERVICE_ORDER`, and `buildCatalogFromConstants` out of `catalog.ts` into `catalog-seed.ts`. Import the shared types (`StepDef`, `FieldDef`, `BillingCadence`, `Catalog`, etc.) from `./catalog`. Keep `catalog.ts` holding: the type exports, `FieldType`, `StepDef`, `FieldDef`, `Catalog*` interfaces, `ServiceSelection`, `StepGroup`, and all resolver/helper functions (`resolveSteps`, `resolveStepGroups`, `getPackages`, `findPackage`, `resolvePackageLabel`, `offeringCadence`, `formatServicePrice`).

- [ ] **Step 2: Fix the three importers**

- `prisma/seed-onboarding-catalog.ts`: import `buildCatalogFromConstants` from `../src/lib/onboarding/catalog-seed`.
- `src/lib/onboarding/__tests__/catalog.test.ts` and `.../seed-parity.test.ts` and `.../section-complete.test.ts` and `.../services.test.ts`: import `buildCatalogFromConstants` from `@/lib/onboarding/catalog-seed`.

- [ ] **Step 3: Confirm no runtime file imports the seed**

Run: `grep -rn "catalog-seed\|buildCatalogFromConstants" src/ --include=*.ts --include=*.tsx | grep -v "__tests__"`
Expected: empty (only tests reference it).

- [ ] **Step 4: Full gate**

Run: `npx tsc --noEmit && npx jest && npm run build`
Expected: all green — the app builds and behaves identically, now fully DB-sourced.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "refactor(onboarding): constants relocated to catalog-seed; catalog is DB-backed

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage (Plan 1 slice):**
- Five tables + `QuestionType` enum → Task 1. ✓
- Immutable keys / seed by stable key / zero answer migration → Task 3 (upsert by key). ✓
- `loadCatalog()` cached + revalidate tag → Task 4. ✓
- Pure resolvers gain `catalog` arg; `section-complete` takes catalog → Task 2. ✓
- `link` + front-page projection preserved as columns → Task 1 (`link`, `frontPageKey`), carried through seed (Task 3) and load (Task 4). Front-page *projection wiring* at `completeOnboarding` is unchanged (still reads `frontPageKey`/FRONT_PAGE_FIELDS) — no code change needed since keys are identical. ✓
- `grant-access` instructions/grantTo preserved → Task 1 columns + seed. ✓
- Enum→string + `type ServiceCode = string` + import swap → Task 6. ✓
- Constants relocated, catalog DB-backed → Task 7. ✓
- Builder UI, retire/purge deletes, retired-answered rendering, grandfathering → **deferred to Plans 2 & 3** (out of scope here, by design). ✓

**Placeholder scan:** every code step shows real code; wide caller edits show the exact transformation pattern + a grep to produce the exact file set (not "handle the rest"). No TBDs.

**Type consistency:** `Catalog` / `CatalogOffering.code: string` used consistently; resolvers take `(catalog, selections)` in Tasks 2, 5, section-complete; `loadCatalog` returns `Catalog`; `assembleCatalog(RawCatalog): Catalog`. `ServiceCode` is the enum type in Tasks 1–5 and becomes `string` in Task 6 — the `CatalogOffering.code`/`CatalogGroup.key` fields are typed `string` from the start, so the Task 6 flip introduces no resolver churn.

**Known follow-ups (Plan 2/3):** `revalidateOnboardingCatalog()` is defined here but only *called* once builder mutations exist (Plan 2). New offerings still need a Service-Setup provisioning mapping (unchanged behavior).
