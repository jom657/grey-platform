# Service Packages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Collapse the 8-value `ServiceCode` enum to 3 (SEO, WEB, ADS), give each service priced **packages** (tiers), make the package a first-class attribute of a service that shows on the plan/table and routes onboarding, and let n8n provision a service + package in one call.

**Architecture:** A `ServiceCode` is the broad service (drives the broad onboarding form). A **package** is a priced tier on the single `ProjectService` row for that code (`@@unique([projectId, code])` already guarantees one row per code). Packages live in a pure-config catalog (`SERVICE_PACKAGES`) carrying label + price + optional package-specific onboarding steps. SEO and WEB packages share one onboarding form per code; **ADS** packages (PPC vs LSA) each carry their own steps, so `resolveSteps` is changed to take `{ code, packageKey }[]` instead of bare codes.

**Tech Stack:** Next.js 16, React 19, Prisma 7 + PostgreSQL (hand-written enum-collapse migration via shadow DB), Jest, Tailwind v4.

---

## Code → package mapping (the source of truth for this plan)

| Code | Label (site naming) | Cadence | Packages (key · label · price) |
|---|---|---|---|
| `SEO` | SEO Services | MONTHLY | `foundation` · Foundation Package · $397/mo · `maps-domination` · Maps Domination · $1,097/mo · `omni-presence` · Omni Presence · $1,997/mo |
| `WEB` | Brand Services | ONE_TIME | `web-design` · Web Design · $2,497 · `brand-story` · Brand Story Session · $497 · `brand-foundation` · Brand Foundation · $797 |
| `ADS` | Paid Ads | MONTHLY | `local-service-ads` · Local Service Ads · *Included — no separate fee* · `pay-per-click` · Pay-Per-Click Advertising · *Flat monthly fee · existing SEO clients* |

**Old → new remap (migration + data):** `LOCAL_SEO, GBP → SEO` · `WEB_DESIGN, BRAND_LOGO → WEB` · `PPC_GOOGLE, LSA, META_ADS → ADS`.

**Onboarding step ownership after collapse:**
- `SEO` code-level steps = old SEO steps + a folded "Local presence" step (local service areas, categories, GBP URL).
- `WEB` code-level steps = old WEB_DESIGN steps + old BRAND_LOGO `brand-logo` step. (All WEB packages share this — the web form already covers brand story/mission/look.)
- `ADS` code-level steps = none. Package `pay-per-click` carries the old PPC steps; package `local-service-ads` carries the old LSA steps. Old META_ADS (social) steps are **dropped** — social isn't a sold package; existing META_ADS rows remap to `ADS` with `packageKey = null`.

**Price model:** `priceCents: number | null`. Numeric packages render `$X/mo` or `$X` by cadence. Non-numeric ADS packages render `priceLabel` instead.

---

## File structure

- `prisma/schema.prisma` — collapse `ServiceCode` enum; add `ProjectService.packageKey String?`.
- `prisma/migrations/<ts>_service_packages/migration.sql` *(new, hand-written)* — dedup-before-remap, enum swap, add column.
- `src/lib/onboarding/catalog.ts` — rewrite to 3 codes; add `PackageDef`, `SERVICE_PACKAGES`, `ServiceSelection`, package/price helpers; change `resolveSteps`/`resolveStepGroups` signatures.
- `src/lib/onboarding/__tests__/catalog.test.ts` *(new)* — package lookup, price formatting, per-package step resolution.
- `src/lib/onboarding/services.ts` — add `parseServiceSelections` (accepts `"SEO"` or `{ code, package }`); validate package key.
- `src/lib/onboarding/__tests__/services.test.ts` *(new)* — selection parsing + package validation.
- `src/actions/onboarding.ts` — `loadServices` returns `ServiceSelection[]`; `ServicePlanItem` + `OnboardingState.services` gain package/price; `addClientService(code, packageKey)`; `setProjectServices` maps to selections.
- `src/components/dashboard/AddServiceDialog.tsx` — package sub-picker (required when packages exist) + price display.
- `src/components/plan/PlanView.tsx` — render package label + price per row.
- `src/components/project/project-services-panel.tsx` — team picker shows package + price; lets team pick a package.
- `src/components/project/project-forms-tab.tsx` — pass `state.services` (now `ServiceSelection[]`) to `resolveStepGroups`.
- `src/components/onboarding/OnboardingWizard.tsx` — same `state.services` type change.
- `src/app/api/ext/projects/route.ts` + `src/app/api/ext/projects/[projectId]/services/route.ts` — accept `services` as code strings **or** `{ code, package }` objects; persist `packageKey`.
- `src/app/api/mcp/route.ts` — `set_project_services` uses the new parser.
- Docs: `CLAUDE.md`, `docs/client-onboarding.md`, `src/components/admin/api-docs-content.tsx`, `MM-Task-Tracker.md`.

---

## Task 1: Schema — collapse enum + add packageKey

**Files:**
- Modify: `prisma/schema.prisma` (enum `ServiceCode` ~line 350; `model ProjectService` line 366-383)

- [ ] **Step 1: Edit the enum** — replace the 8 values with 3:

```prisma
enum ServiceCode {
  SEO
  WEB
  ADS
}
```

- [ ] **Step 2: Add the column** — in `model ProjectService`, after `code ServiceCode`:

```prisma
  code              ServiceCode
  // Priced tier within the service (e.g. "omni-presence"). Null for services
  // with no packages or legacy rows. Validated against SERVICE_PACKAGES in
  // src/lib/onboarding/catalog.ts — never a free-form value from the client.
  packageKey        String?
```

- [ ] **Step 3: Validate** — Run: `npx prisma validate`  Expected: "The schema is valid 🎉"

- [ ] **Step 4: Commit**

```bash
git add prisma/schema.prisma
git commit -m "feat(services): collapse ServiceCode to SEO/WEB/ADS + add packageKey"
```

---

## Task 2: Hand-written migration (dedup → remap → swap → add column)

**Files:**
- Create: `prisma/migrations/<timestamp>_service_packages/migration.sql`

Postgres can't drop enum values in place, and the `@@unique([projectId, code])` constraint means two old codes collapsing to the same new code on one project would collide. So: dedup colliding rows first, then cast via `USING`.

- [ ] **Step 1: Scaffold the migration without applying**

Run: `npx prisma migrate dev --create-only --name service_packages`
Expected: creates `prisma/migrations/<ts>_service_packages/migration.sql` (auto-generated SQL will be wrong for an enum collapse — replace it entirely in the next step).

- [ ] **Step 2: Replace the file contents** with this exact SQL:

```sql
-- 1. Dedup: when multiple old codes on the SAME project map to the SAME new
--    code, keep the earliest row and delete the rest (avoids unique collision).
DELETE FROM "ProjectService" a
USING "ProjectService" b
WHERE a.ctid > b.ctid
  AND a."projectId" = b."projectId"
  AND (CASE
        WHEN a."code" IN ('WEB_DESIGN','BRAND_LOGO') THEN 'WEB'
        WHEN a."code" IN ('PPC_GOOGLE','LSA','META_ADS') THEN 'ADS'
        WHEN a."code" IN ('LOCAL_SEO','GBP') THEN 'SEO'
        ELSE a."code"::text
      END)
    = (CASE
        WHEN b."code" IN ('WEB_DESIGN','BRAND_LOGO') THEN 'WEB'
        WHEN b."code" IN ('PPC_GOOGLE','LSA','META_ADS') THEN 'ADS'
        WHEN b."code" IN ('LOCAL_SEO','GBP') THEN 'SEO'
        ELSE b."code"::text
      END);

-- 2. New enum type.
CREATE TYPE "ServiceCode_new" AS ENUM ('SEO', 'WEB', 'ADS');

-- 3. Remap + retype the column in one shot.
ALTER TABLE "ProjectService"
  ALTER COLUMN "code" TYPE "ServiceCode_new"
  USING (CASE
    WHEN "code" IN ('WEB_DESIGN','BRAND_LOGO') THEN 'WEB'
    WHEN "code" IN ('PPC_GOOGLE','LSA','META_ADS') THEN 'ADS'
    WHEN "code" IN ('LOCAL_SEO','GBP') THEN 'SEO'
    ELSE "code"::text
  END::"ServiceCode_new");

-- 4. Swap the type name.
DROP TYPE "ServiceCode";
ALTER TYPE "ServiceCode_new" RENAME TO "ServiceCode";

-- 5. New package column.
ALTER TABLE "ProjectService" ADD COLUMN "packageKey" TEXT;
```

- [ ] **Step 3: Apply + regenerate client**

Run: `npx prisma migrate dev`
Expected: migration applies cleanly; `✔ Generated Prisma Client`. (If the generated client looks stale on Windows, also run `npx prisma generate`.)

- [ ] **Step 4: Verify the enum** — Run: `npx prisma db execute --stdin <<< "SELECT unnest(enum_range(NULL::\"ServiceCode\"));"` (or inspect in a DB client). Expected: SEO, WEB, ADS only.

- [ ] **Step 5: Commit**

```bash
git add prisma/migrations
git commit -m "feat(services): migrate ProjectService to 3 codes + packageKey (with remap)"
```

---

## Task 3: Catalog rewrite — 3 codes, packages, prices, per-package steps

**Files:**
- Modify: `src/lib/onboarding/catalog.ts` (whole file)
- Test: `src/lib/onboarding/__tests__/catalog.test.ts` (new)

- [ ] **Step 1: Write the failing test first**

```ts
// src/lib/onboarding/__tests__/catalog.test.ts
import {
  SERVICE_PACKAGES, SERVICE_ORDER, SERVICE_META,
  getPackages, resolvePackageLabel, formatServicePrice,
  resolveSteps, resolveStepGroups,
} from "@/lib/onboarding/catalog";

describe("service catalog (packages)", () => {
  it("has exactly SEO, WEB, ADS in order", () => {
    expect(SERVICE_ORDER).toEqual(["SEO", "WEB", "ADS"]);
  });

  it("exposes packages per code", () => {
    expect(getPackages("SEO").map((p) => p.key)).toEqual([
      "foundation", "maps-domination", "omni-presence",
    ]);
    expect(getPackages("ADS").map((p) => p.key)).toEqual([
      "local-service-ads", "pay-per-click",
    ]);
  });

  it("formats numeric monthly + one-time prices", () => {
    expect(formatServicePrice("SEO", "foundation")).toBe("$397/mo");
    expect(formatServicePrice("WEB", "web-design")).toBe("$2,497");
  });

  it("formats non-numeric ADS packages via priceLabel", () => {
    expect(formatServicePrice("ADS", "local-service-ads")).toBe("Included — no separate fee");
  });

  it("resolves package label", () => {
    expect(resolvePackageLabel("SEO", "omni-presence")).toBe("Omni Presence");
    expect(resolvePackageLabel("SEO", null)).toBe(null);
  });

  it("ADS pay-per-click pulls PPC steps; local-service-ads pulls LSA steps", () => {
    const ppc = resolveSteps([{ code: "ADS", packageKey: "pay-per-click" }]).map((s) => s.key);
    expect(ppc).toContain("ppc-campaign");
    expect(ppc).not.toContain("lsa");
    const lsa = resolveSteps([{ code: "ADS", packageKey: "local-service-ads" }]).map((s) => s.key);
    expect(lsa).toContain("lsa");
    expect(lsa).not.toContain("ppc-campaign");
  });

  it("SEO packages all share one form (no package-specific steps)", () => {
    const a = resolveSteps([{ code: "SEO", packageKey: "foundation" }]).map((s) => s.key);
    const b = resolveSteps([{ code: "SEO", packageKey: "omni-presence" }]).map((s) => s.key);
    expect(a).toEqual(b);
  });

  it("groups attribute package steps to the service group", () => {
    const groups = resolveStepGroups([{ code: "ADS", packageKey: "pay-per-click" }]);
    const ads = groups.find((g) => g.key === "ADS");
    expect(ads?.steps.some((s) => s.key === "ppc-campaign")).toBe(true);
  });
});
```

- [ ] **Step 2: Run it — Expected: FAIL** (`getPackages`/`formatServicePrice` undefined). Run: `npx jest src/lib/onboarding/__tests__/catalog.test.ts`

- [ ] **Step 3: Rewrite `catalog.ts`.** Keep `BillingCadence`, `FieldType`, `FieldDef`, `StepDef`, `COMMON_STEPS`, `AGENCY_ACCESS_EMAIL`, `SEARCH_CONSOLE_ACCESS`, `GBP_ACCESS_FIELD` unchanged. Replace `SERVICE_META`, `SERVICE_STEPS`, `SERVICE_ORDER`, `resolveSteps`, `resolveStepGroups` and ADD the package layer.

  **3a. `SERVICE_META` (3 codes, site labels):**

```ts
export const SERVICE_META: Record<
  ServiceCode,
  { label: string; blurb: string; cadence: BillingCadence }
> = {
  SEO: { label: "SEO Services", blurb: "Organic search growth + local rankings.", cadence: "MONTHLY" },
  WEB: { label: "Brand Services", blurb: "Website design + brand identity.", cadence: "ONE_TIME" },
  ADS: { label: "Paid Ads", blurb: "Google Ads + Local Services Ads.", cadence: "MONTHLY" },
};
```

  **3b. Reuse the existing step arrays.** Move the body of the old `SEO` step list into `const SEO_STEPS: StepDef[] = [ ... ]` and add a folded local-presence step at the end of it:

```ts
const LOCAL_PRESENCE_STEP: StepDef = {
  key: "local-presence",
  title: "Local presence",
  fields: [
    { key: "localServiceAreas", label: "Service areas / neighborhoods", type: "textarea", link: "serviceArea" },
    { key: "localCategories", label: "Business categories", type: "text", placeholder: "Primary + secondary categories" },
    { key: "gmbUrl", label: "Google Business Profile URL", type: "url", link: "gbpUrl" },
  ],
};
// SEO_STEPS = [ seo-profile, seo-marketing, seo-access, SEARCH_CONSOLE_ACCESS, LOCAL_PRESENCE_STEP ]
```

  Keep the old `PPC_GOOGLE` steps as `const ADS_PPC_STEPS: StepDef[]` and the old `LSA` steps as `const ADS_LSA_STEPS: StepDef[]`. Keep the old `WEB_DESIGN` steps + the old `BRAND_LOGO` `brand-logo` step as `const WEB_STEPS: StepDef[]` (concatenate). **Delete the old social/META_ADS steps entirely.**

  **3c. `SERVICE_STEPS` (code-level only — ADS empty):**

```ts
export const SERVICE_STEPS: Record<ServiceCode, StepDef[]> = {
  SEO: SEO_STEPS,
  WEB: WEB_STEPS,
  ADS: [], // ADS onboarding is package-specific (see SERVICE_PACKAGES)
};
```

  **3d. Package layer:**

```ts
export interface PackageDef {
  /** stable key persisted in ProjectService.packageKey — never change once shipped */
  key: string;
  label: string;
  /** Price in cents. Null when the price is non-numeric (use priceLabel). */
  priceCents: number | null;
  /** Display string shown when priceCents is null (e.g. "Included"). */
  priceLabel?: string;
  /** Optional package-specific onboarding steps, appended after the code's steps. */
  steps?: StepDef[];
}

export const SERVICE_PACKAGES: Record<ServiceCode, PackageDef[]> = {
  SEO: [
    { key: "foundation", label: "Foundation Package", priceCents: 39700 },
    { key: "maps-domination", label: "Maps Domination", priceCents: 109700 },
    { key: "omni-presence", label: "Omni Presence", priceCents: 199700 },
  ],
  WEB: [
    { key: "web-design", label: "Web Design", priceCents: 249700 },
    { key: "brand-story", label: "Brand Story Session", priceCents: 49700 },
    { key: "brand-foundation", label: "Brand Foundation", priceCents: 79700 },
  ],
  ADS: [
    { key: "local-service-ads", label: "Local Service Ads", priceCents: null, priceLabel: "Included — no separate fee", steps: ADS_LSA_STEPS },
    { key: "pay-per-click", label: "Pay-Per-Click Advertising", priceCents: null, priceLabel: "Flat monthly fee · existing SEO clients", steps: ADS_PPC_STEPS },
  ],
};

export interface ServiceSelection {
  code: ServiceCode;
  packageKey: string | null;
}

export function getPackages(code: ServiceCode): PackageDef[] {
  return SERVICE_PACKAGES[code] ?? [];
}

export function findPackage(code: ServiceCode, key: string | null): PackageDef | null {
  if (!key) return null;
  return getPackages(code).find((p) => p.key === key) ?? null;
}

export function resolvePackageLabel(code: ServiceCode, key: string | null): string | null {
  return findPackage(code, key)?.label ?? null;
}

export function formatServicePrice(code: ServiceCode, key: string | null): string {
  const pkg = findPackage(code, key);
  if (!pkg) return "";
  if (pkg.priceCents == null) return pkg.priceLabel ?? "";
  const dollars = (pkg.priceCents / 100).toLocaleString("en-US", {
    style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0,
  });
  return SERVICE_META[code].cadence === "MONTHLY" ? `${dollars}/mo` : dollars;
}
```

  **3e. `SERVICE_ORDER` + resolvers (new signature `ServiceSelection[]`):**

```ts
export const SERVICE_ORDER: ServiceCode[] = [
  ServiceCode.SEO, ServiceCode.WEB, ServiceCode.ADS,
];

export function resolveSteps(selections: ServiceSelection[]): StepDef[] {
  const seen = new Set<string>();
  const out: StepDef[] = [];
  const push = (s: StepDef) => { if (!seen.has(s.key)) { seen.add(s.key); out.push(s); } };
  COMMON_STEPS.forEach(push);
  for (const code of SERVICE_ORDER) {
    const sel = selections.find((s) => s.code === code);
    if (!sel) continue;
    (SERVICE_STEPS[code] ?? []).forEach(push);
    findPackage(code, sel.packageKey)?.steps?.forEach(push);
  }
  return out;
}

export function resolveStepGroups(selections: ServiceSelection[]): StepGroup[] {
  const seen = new Set<string>();
  const groups: StepGroup[] = [];
  const take = (steps: StepDef[]): StepDef[] => {
    const picked: StepDef[] = [];
    for (const s of steps) { if (!seen.has(s.key)) { seen.add(s.key); picked.push(s); } }
    return picked;
  };
  const common = take(COMMON_STEPS);
  if (common.length) groups.push({ key: "common", label: "General", steps: common });
  for (const code of SERVICE_ORDER) {
    const sel = selections.find((s) => s.code === code);
    if (!sel) continue;
    const pkgSteps = findPackage(code, sel.packageKey)?.steps ?? [];
    const steps = take([...(SERVICE_STEPS[code] ?? []), ...pkgSteps]);
    if (steps.length) groups.push({ key: code, label: SERVICE_META[code].label, steps });
  }
  return groups;
}
```

- [ ] **Step 4: Run tests — Expected: PASS.** Run: `npx jest src/lib/onboarding/__tests__/catalog.test.ts`

- [ ] **Step 5: Commit**

```bash
git add src/lib/onboarding/catalog.ts src/lib/onboarding/__tests__/catalog.test.ts
git commit -m "feat(services): package catalog + prices + per-package onboarding steps"
```

---

## Task 4: Service-selection parser (n8n payload)

**Files:**
- Modify: `src/lib/onboarding/services.ts`
- Test: `src/lib/onboarding/__tests__/services.test.ts` (new)

- [ ] **Step 1: Failing test**

```ts
import { parseServiceSelections } from "@/lib/onboarding/services";

describe("parseServiceSelections", () => {
  it("accepts bare code strings (package null)", () => {
    expect(parseServiceSelections(["SEO"])).toEqual({
      valid: [{ code: "SEO", packageKey: null }], invalid: [],
    });
  });
  it("accepts {code, package} objects + validates the package", () => {
    expect(parseServiceSelections([{ code: "seo", package: "omni-presence" }])).toEqual({
      valid: [{ code: "SEO", packageKey: "omni-presence" }], invalid: [],
    });
  });
  it("rejects an unknown package for a known code", () => {
    const r = parseServiceSelections([{ code: "SEO", package: "nope" }]);
    expect(r.valid).toEqual([]);
    expect(r.invalid).toContain("SEO:nope");
  });
  it("rejects an unknown code", () => {
    expect(parseServiceSelections(["BOGUS"]).invalid).toContain("BOGUS");
  });
});
```

- [ ] **Step 2: Run — Expected: FAIL** (`parseServiceSelections` undefined).

- [ ] **Step 3: Implement** — append to `services.ts` (keep existing `parseServiceCodes` for callers that only need codes):

```ts
import { getPackages } from "@/lib/onboarding/catalog";
import type { ServiceSelection } from "@/lib/onboarding/catalog";

/**
 * Parse an incoming services list (n8n payload). Each entry is either a bare
 * code string ("SEO") or an object { code, package }. Codes are upper-cased +
 * validated against ServiceCode; package keys are validated against
 * SERVICE_PACKAGES for that code. Invalid entries are returned in `invalid`
 * (code as-is, or "CODE:package" for a bad package) so routes can 400.
 */
export function parseServiceSelections(input: unknown): {
  valid: ServiceSelection[];
  invalid: string[];
} {
  const valid: ServiceSelection[] = [];
  const invalid: string[] = [];
  if (!Array.isArray(input)) return { valid, invalid };

  for (const raw of input) {
    const codeRaw = typeof raw === "string" ? raw
      : raw && typeof raw === "object" && typeof (raw as { code?: unknown }).code === "string"
        ? (raw as { code: string }).code : null;
    if (!codeRaw) { invalid.push(String(raw)); continue; }

    const code = codeRaw.trim().toUpperCase();
    if (!ALL_CODES.has(code)) { invalid.push(codeRaw); continue; }
    const sc = code as ServiceCode;

    const pkgRaw = raw && typeof raw === "object" ? (raw as { package?: unknown }).package : undefined;
    let packageKey: string | null = null;
    if (typeof pkgRaw === "string" && pkgRaw.trim()) {
      const key = pkgRaw.trim();
      if (!getPackages(sc).some((p) => p.key === key)) { invalid.push(`${code}:${key}`); continue; }
      packageKey = key;
    }
    if (!valid.some((v) => v.code === sc)) valid.push({ code: sc, packageKey });
  }
  return { valid, invalid };
}
```

(Add `import { ServiceCode } from "@prisma/client";` is already present.)

- [ ] **Step 4: Run — Expected: PASS.**

- [ ] **Step 5: Commit**

```bash
git add src/lib/onboarding/services.ts src/lib/onboarding/__tests__/services.test.ts
git commit -m "feat(services): parse {code, package} selections from n8n payload"
```

---

## Task 5: Server actions — thread packageKey + price through

**Files:**
- Modify: `src/actions/onboarding.ts`

- [ ] **Step 1: `loadServices` returns selections.** Change (line 67-73):

```ts
async function loadServices(projectId: string): Promise<ServiceSelection[]> {
  const rows = await prisma.projectService.findMany({
    where: { projectId },
    select: { code: true, packageKey: true },
  });
  return SERVICE_ORDER
    .filter((c) => rows.some((r) => r.code === c))
    .map((c) => ({ code: c, packageKey: rows.find((r) => r.code === c)!.packageKey }));
}
```
Add `ServiceSelection`, `findPackage`, `formatServicePrice`, `resolvePackageLabel` to the catalog import. All existing `resolveSteps(services)` / `resolveSteps(await loadServices(...))` calls now type-check unchanged.

- [ ] **Step 2: `OnboardingState.services` type** (line 51) → `services: ServiceSelection[];`. The `getOnboardingState` return already assigns `loadServices` output — confirm it returns the selection array.

- [ ] **Step 3: `setProjectServices`** (line ~704) — `resolveSteps(valid)` must map to selections:

```ts
const totalSteps = resolveSteps(valid.map((code) => ({ code, packageKey: null }))).length;
```

- [ ] **Step 4: `ServicePlanItem`** (line 721) — add fields:

```ts
export interface ServicePlanItem {
  code: ServiceCode;
  label: string;
  cadence: BillingCadence;
  billingStatus: BillingStatus;
  lastPaidAt: string | null;
  requestedByClient: boolean;
  packageKey: string | null;
  packageLabel: string | null;
  priceDisplay: string; // "" when no package
}
```
And in `loadServiceDetails` (line 732), select `packageKey` and populate:

```ts
select: { code: true, billingStatus: true, lastPaidAt: true, requestedByClient: true, packageKey: true },
// ...inside map:
packageKey: r.packageKey,
packageLabel: resolvePackageLabel(c, r.packageKey),
priceDisplay: formatServicePrice(c, r.packageKey),
```

- [ ] **Step 5: `addClientService` takes a package** (line 797). New signature + persistence:

```ts
export async function addClientService(
  projectId: string,
  code: string,
  packageKey?: string | null,
): Promise<{ ok: boolean; error?: string; redirectTo?: string }> {
```
After `const svc = valid[0];`, validate the package (required when the service has packages):

```ts
const pkgs = getPackages(svc);
let pkgKey: string | null = null;
if (pkgs.length > 0) {
  if (!packageKey || !pkgs.some((p) => p.key === packageKey)) {
    return { ok: false, error: "Please choose a package for this service." };
  }
  pkgKey = packageKey;
}
```
Then write `packageKey: pkgKey` in both the `create` (line 829) and the canceled-row reactivation `update` (line 821) data. Use `pkgKey` for the totalSteps recompute too:

```ts
const totalSteps = resolveSteps([
  ...(await loadServices(projectId)),
]).length; // loadServices now includes the just-written packageKey
```

- [ ] **Step 6: `npx tsc --noEmit`** — fix any remaining `resolveSteps`/`services` call-site type errors in this file. Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add src/actions/onboarding.ts
git commit -m "feat(services): persist + surface packageKey, label, price in plan actions"
```

---

## Task 6: Add-a-service dialog — package picker + price

**Files:**
- Modify: `src/components/dashboard/AddServiceDialog.tsx`

- [ ] **Step 1: Add package state + a second selection step.** After a service with `getPackages(code).length > 0` is chosen, render its packages as a radio sub-list (label + `formatServicePrice(code, pkg.key)` on the right). Track `selectedPackage`. Import `getPackages, formatServicePrice, SERVICE_PACKAGES` from the catalog.

- [ ] **Step 2: Gate the confirm button.** Disable "Add & continue setup" until: a service is selected AND (it has no packages OR a package is selected). Pass the package to the action:

```ts
const res = await addClientService(projectId, selected, selectedPackage);
```

- [ ] **Step 3: Reset `selectedPackage` when the service changes or the dialog closes** (mirror the existing `selected`/`error` reset in `onOpenChange`).

- [ ] **Step 4: Verify** — `npx tsc --noEmit` clean; `npm run lint` clean. Manual: open dialog → pick SEO → three priced packages appear → confirm disabled until one chosen → add → lands PENDING with the package.

- [ ] **Step 5: Commit**

```bash
git add src/components/dashboard/AddServiceDialog.tsx
git commit -m "feat(plan): package picker + prices in Add a service dialog"
```

---

## Task 7: Plan view + team services panel — show package + price

**Files:**
- Modify: `src/components/plan/PlanView.tsx` (service `<li>`, line 123-144)
- Modify: `src/components/project/project-services-panel.tsx`

- [ ] **Step 1: PlanView row** — under the service label, show package + price. Replace the sub-line (line 131-135):

```tsx
<p className="truncate text-[14px] font-medium">
  {s.label}
  {s.packageLabel && <span className="ml-1.5 text-muted-foreground">· {s.packageLabel}</span>}
</p>
<p className="mt-0.5 text-[12px] text-muted-foreground">
  {s.priceDisplay && <span className="text-foreground/80">{s.priceDisplay}</span>}
  {s.priceDisplay && (s.lastPaidAt || s.cadence) && <> · </>}
  {s.cadence === "MONTHLY" ? "Monthly" : "One-time"}
  {s.lastPaidAt && <> · Last paid {formatDate(s.lastPaidAt)}</>}
</p>
```

- [ ] **Step 2: Team services panel** — render `packageLabel` + `priceDisplay` on each row (read `project-services-panel.tsx` to match its row markup; it consumes `ServicePlanItem`, which now carries the fields). If the team picker lets you toggle a service on, also let it pick a package when the service has them (reuse the `getPackages` + radio pattern from Task 6); pass the package to `setProjectServices` or `addClientService` as appropriate. If the team panel uses `setProjectServices(codes[])`, extend it to carry packages (see note) — otherwise leave team package-setting to a follow-up and default `packageKey: null`.

> **Scope note:** `setProjectServices` currently takes `ServiceCode[]`. Full team-side package editing is optional for v1 — the n8n + client-self-add paths set packages. If you keep `setProjectServices` code-only, team-added services get `packageKey = null` (no package-specific onboarding until set elsewhere). Document this in the panel.

- [ ] **Step 3: Verify** — `npx tsc --noEmit`; `npm run lint`. Manual: plan shows "SEO Services · Omni Presence" + "$1,997/mo · Monthly" in light + dark.

- [ ] **Step 4: Commit**

```bash
git add src/components/plan/PlanView.tsx src/components/project/project-services-panel.tsx
git commit -m "feat(plan): show package + price on plan and team services panel"
```

---

## Task 8: Forms tab + wizard — selection-typed services

**Files:**
- Modify: `src/components/project/project-forms-tab.tsx` (line 152)
- Modify: `src/components/onboarding/OnboardingWizard.tsx`

- [ ] **Step 1: forms-tab** — `state.services` is now `ServiceSelection[]`; `resolveStepGroups(state.services)` already accepts it. Confirm no other use of `state.services` assumes `ServiceCode[]` (e.g. `.includes(code)`); if so, map `.map((s) => s.code)`.

- [ ] **Step 2: OnboardingWizard** — same: it calls `resolveStepGroups(state.services)` / `resolveSteps`. Update any `state.services` consumer that expected bare codes to read `.code`.

- [ ] **Step 3: Verify** — `npx tsc --noEmit` clean across both. Manual: a project with ADS + `pay-per-click` shows PPC steps in the wizard/forms; with `local-service-ads` shows LSA steps; SEO shows the SEO form regardless of tier.

- [ ] **Step 4: Commit**

```bash
git add src/components/project/project-forms-tab.tsx src/components/onboarding/OnboardingWizard.tsx
git commit -m "refactor(onboarding): pass service selections (code+package) to step resolvers"
```

---

## Task 9: ext API + MCP — accept package in provisioning

**Files:**
- Modify: `src/app/api/ext/projects/route.ts`
- Modify: `src/app/api/ext/projects/[projectId]/services/route.ts`
- Modify: `src/app/api/mcp/route.ts`
- Modify: `src/lib/onboarding/services.ts` (`addProjectServices` accepts selections)

- [ ] **Step 1: `addProjectServices` accepts selections.** Change its signature to take `ServiceSelection[]` and write `packageKey`:

```ts
export async function addProjectServices(
  projectId: string,
  selections: ServiceSelection[],
): Promise<number> {
  if (selections.length === 0) return 0;
  const res = await prisma.projectService.createMany({
    data: selections.map((s) => ({ projectId, code: s.code, packageKey: s.packageKey })),
    skipDuplicates: true,
  });
  return res.count;
}
```

- [ ] **Step 2: `POST /api/ext/projects`** — swap `parseServiceCodes(body.services)` → `parseServiceSelections(body.services)`; the `valid` array is now `ServiceSelection[]`; pass it straight to `addProjectServices`. Update the response `services` to map `valid.map((s) => s.code)` (or include package — your call; keep `.code` for back-compat). Update the readback `findMany` to also select `packageKey` if you choose to echo it.

- [ ] **Step 3: `PUT /api/ext/projects/[projectId]/services`** — same swap to `parseServiceSelections` + `addProjectServices(projectId, valid)`. Invalid → `400 Unknown service/package: …`.

- [ ] **Step 4: MCP `set_project_services`** — route through `parseServiceSelections` (accept the object form). Keep the tool's documented input back-compatible (string array still valid).

- [ ] **Step 5: Verify** — `npx tsc --noEmit`. Manual curl with API key:

```bash
curl -X POST localhost:3000/api/ext/projects -H "Authorization: Bearer <key>" \
  -H "Content-Type: application/json" \
  -d '{"name":"Pkg Test","ownerId":"<id>","clientEmail":"t@t.com","services":[{"code":"SEO","package":"omni-presence"}]}'
# Expect 201; ProjectService row has packageKey="omni-presence".
curl ... -d '{"...":"...","services":[{"code":"SEO","package":"bogus"}]}'
# Expect 400 Unknown service/package: SEO:bogus
```

- [ ] **Step 6: Commit**

```bash
git add src/app/api/ext/projects src/app/api/mcp/route.ts src/lib/onboarding/services.ts
git commit -m "feat(api): accept {code, package} in project provisioning + MCP"
```

---

## Task 10: Docs + full verification

**Files:**
- Modify: `CLAUDE.md` (Analytics/onboarding service notes — update ServiceCode list to SEO/WEB/ADS + packages)
- Modify: `docs/client-onboarding.md`
- Modify: `src/components/admin/api-docs-content.tsx` (services payload now supports `{code, package}`)
- Modify: `MM-Task-Tracker.md` (ext + MCP service docs)

- [ ] **Step 1: Update each doc** to the 3-code model, the package catalog, the price model, and the n8n `{code, package}` payload (+ form_id → code+package mapping example).

- [ ] **Step 2: Full type + lint + test sweep**

Run: `npx tsc --noEmit && npm run lint && npx jest src/lib/onboarding`
Expected: all clean / green.

- [ ] **Step 3: Manual end-to-end** (light + dark): provision via curl with a package → client logs in → plan shows package + price → wizard shows the right per-package steps (ADS) → add a second service via the dialog (package required) → team panel shows package + price.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md docs/client-onboarding.md src/components/admin/api-docs-content.tsx MM-Task-Tracker.md
git commit -m "docs(services): 3-code model + packages + {code,package} provisioning"
```

---

## Self-review notes

- **Spec coverage:** enum collapse (T1-2) ✓ · packages+prices (T3) ✓ · n8n payload (T4,T9) ✓ · plan/table display (T7) ✓ · add-service picker (T6) ✓ · per-package ADS onboarding (T3,T8) ✓ · docs (T10) ✓.
- **Migration safety:** dedup-before-remap prevents unique-constraint collisions; `USING` CASE casts old→new in one statement; column added after swap.
- **Signature change:** `resolveSteps`/`resolveStepGroups` now take `ServiceSelection[]`; `loadServices` feeds them, so most call sites are unchanged. Only `setProjectServices` (maps codes→selections) and any `state.services` consumer expecting bare codes need edits (T5, T8).
- **Type consistency:** `ServiceSelection { code, packageKey }`, `PackageDef { key, label, priceCents, priceLabel?, steps? }`, `ServicePlanItem` +{ packageKey, packageLabel, priceDisplay } used identically across tasks.
- **Open v1 scope:** team-side package editing in `project-services-panel` is optional (note in T7); social/META_ADS onboarding steps dropped (existing rows remap to ADS, packageKey null); PPC "existing SEO clients" is display-only (no enforcement).
