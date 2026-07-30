# Dynamic onboarding builder — admin-managed services, forms & questions

**Status:** draft · **Date:** 2026-07-30

## Goal

Let admins fully design and control the onboarding catalog from the UI — create,
edit, reorder, and delete **service groups, offerings, forms, and questions** —
with **no code change or deploy**. Today the entire catalog is hardcoded TS in
`src/lib/onboarding/catalog.ts`; every wording tweak or new service is a
developer task. The team adjusts this constantly, so it should be data-driven.

The resolver logic (`resolveSteps` / `resolveStepGroups`) is already generic
dedup-by-key over a data structure. This project moves that data structure from
TS constants into DB tables and keeps the same resolver contract, so the ~19
downstream consumers barely change.

## Current model (what we're replacing)

Three layers of pure TS config in `catalog.ts`:

1. **`ServiceCode`** — a Prisma enum (`PACKAGES | SEO | ADS | WEB | AUTOMATION |
   WEB_OWEN`). A *group* (nav category).
2. **`SERVICE_PACKAGES[code]`** — the *offerings* in each group (`PackageDef`:
   key, label, blurb, priceCents, priceLabel, cadence, `steps`).
3. **`StepDef` / `FieldDef`** — the forms (steps) and questions (fields). Nine
   `FieldType`s: `text | textarea | url | select | multiselect | boolean | date
   | file | grant-access`.

Resolution: `resolveSteps(selections)` unions each held offering's `steps`,
prepends `COMMON_STEPS`, dedups by `StepDef.key`. `resolveStepGroups` does the
same but tagged by origin group.

Persistence that references the catalog by **key** (this is what makes the
migration answer-safe):
- **`OnboardingStepState`** — `@@unique([onboardingId, stepKey])`, `answers`
  JSON `Record<fieldKey, unknown>`. Keyed by `stepKey` + `fieldKey`.
- **`ClientService`** — `@@unique([clientAccountId, code, packageKey])`,
  `code` is the `ServiceCode` enum, `packageKey` a string. Carries
  `billingStatus`, `lastPaidAt`, `provisionedAt`.
- **`ServicePackageConfig`** — `@@unique([code, packageKey])`, the provisioning
  board/Drive mapping.

Behaviors that live in the field definition and must survive the move:
- **`link`** — shared-concept token; the wizard syncs fields across forms that
  carry the same `link` so a client answers a duplicate once.
- **front-page projection** — certain field keys map into
  `ProjectOverview.sectionData.frontPage` at `completeOnboarding`.
- **`grant-access`** fields carry `instructions[]` + `grantTo`.
- **`alwaysInclude`** — the `COMMON_STEPS` shown to every client.

## Target model

### New tables

| Table | Purpose | Fields |
|---|---|---|
| **ServiceGroup** | the buckets (PACKAGES/SEO/ADS/WEB/AUTOMATION/WEB_OWEN + future) | `id`, `key` (unique, immutable), `label`, `blurb`, `defaultCadence` (MONTHLY/ONE_TIME), `internalOnly`, `position`, `retiredAt` |
| **Offering** | Local SEO, Omni Presence, Facebook Ads… | `id`, `groupId`, `key` (unique within group, immutable), `label`, `blurb`, `priceCents`, `priceLabel`, `cadence` (nullable → group default), `position`, `retiredAt` |
| **FormSection** | a reusable question block (a "form"/step) | `id`, `key` (unique, immutable), `title`, `description`, `alwaysInclude` (the common/General block), `position`, `retiredAt` |
| **Question** | one field | `id`, `sectionId`, `key` (unique within section, immutable), `label`, `type` (9-value enum), `help`, `placeholder`, `required`, `options` String[], `link`, `frontPageKey`, `instructions` String[], `grantTo`, `position`, `retiredAt` |
| **OfferingSection** | which forms an offering asks | `id`, `offeringId`, `sectionId`, `position`, `@@unique([offeringId, sectionId])` |

**Immutable keys.** `key` on every table is generated once at creation
(slug from label + collision suffix) and is **never editable in the builder**.
Admins rename *labels* freely; the key underneath never moves. This is the
single invariant that makes renames/edits incapable of orphaning data — answers,
plan rows, and provisioning all reference keys, not labels.

**Retirement, not just deletion.** `retiredAt` (nullable timestamp) is the
soft-delete marker. A retired row is hidden from the builder's active lists and
from every *new/active* resolution — but is still loadable by key so answered
data renders with a real label (see "Data-handling rules").

### Enum → string

`ServiceCode` stops being a Prisma enum and becomes a **string group key**:
- `ClientService.code`: `ServiceCode` → `String` (references `ServiceGroup.key`).
- `ServicePackageConfig.code`: `ServiceCode` → `String`.
- Export `export type ServiceCode = string` from `catalog.ts` so the ~19 files
  importing the enum type keep compiling after a mechanical import swap
  (`@prisma/client` → `@/lib/onboarding/catalog`).
- `set_project_services` (MCP + REST) already parses codes as strings; it now
  validates against `ServiceGroup`/`Offering` rows instead of the enum.

Existing enum values in the DB (`"SEO"`, `"PACKAGES"`, …) are preserved verbatim
as strings by the migration, so no `ClientService` row changes value.

### Code layer — same contract, DB-backed

`catalog.ts` keeps its exported functions so consumers barely change:

- **`loadCatalog(): Promise<Catalog>`** — reads the five tables (active rows
  only, `retiredAt IS NULL`), assembles the same in-memory structure the
  constants used to provide. Cached with `unstable_cache` under tag
  `"onboarding-catalog"`; every builder mutation calls
  `revalidateTag("onboarding-catalog")`.
- **`resolveSteps(catalog, selections)` / `resolveStepGroups(catalog,
  selections)`** — stay **pure functions**, same dedup + ordering, now ordered
  by DB `position`. Signature gains the `catalog` argument (callers are already
  async and load it first).
- **`resolveRetiredAnsweredSteps(catalog, selections, storedAnswerKeys)`** —
  NEW pure helper. Diffs the set of `stepKey`/`fieldKey` present in a specific
  onboarding's stored answers against the active resolved set, and returns the
  retired forms/questions that have a stored value, so the renderer can show
  them read-only. Loads retired definitions by key (a second, retirement-aware
  catalog read, or an "include retired" flag on `loadCatalog`).
- **`section-complete`** takes the resolved groups (or catalog) in — stays pure
  and unit-testable.

### Builder UI

Lives as a new **"Onboarding" tab on `/templates`** (alongside Project
Templates / Email / Service Setup — the natural home since Service Setup already
deals with services). ADMIN/MANAGER only. Screens:

1. **Groups** — list with reorder (drag), add, rename, mark internal, delete
   (impact-aware). 
2. **Offering editor** — label/blurb/price/cadence, plus a picker to attach
   which **forms** (`FormSection`s) this offering asks. Reorder attached forms.
3. **Forms library** — the reusable `FormSection`s. Edit questions inline (add /
   reorder / retype / delete), toggle `alwaysInclude` (common), and attach the
   form to one or many offerings.
4. **Question editor** — type picker (the full 9-type set), label / help /
   placeholder / required / options / `link` / `frontPageKey`; `grant-access`
   reveals instructions + grant-to.
5. **Live preview** — reuses the existing `OnboardingWizard` field renderer so
   admins see exactly what the client sees.

## Data-handling rules (the core of this spec)

**Principle: we edit/delete the *definition*, never the client's *data*.**
Because keys are immutable, renames and re-wording never orphan anything. Only
deletes and question-type changes touch stored data, and both preserve it.

| Operation | Saved answers | Plan / billing (`ClientService`) |
|---|---|---|
| Rename label/help/options/price; reorder; move form to another offering | untouched, still resolve | untouched |
| **Delete question/form** with **0 stored answers anywhere** | n/a — hard purge | — |
| **Delete question/form** that **any client answered** | **retire** (`retiredAt` set) — hidden for everyone *without* a value; still renders read-only for anyone *with* a value | — |
| **Delete offering/group** with **0 client holds** | hard purge; its `ServicePackageConfig` purged too | — |
| **Delete offering/group** that **clients hold** | **retire** — vanishes from builder + pickers | `ClientService` rows **retired, not deleted** — kept as billing history, shown as a "retired service" on the plan card |
| **Change a question's type** | value kept; renderer shows it read-only ("Previously answered") if it no longer fits the new type; builder warns at change time | — |
| **Add a question/form to an offering** completed clients hold | **grandfathered** — new questions apply only to clients who onboard *after* the change; finished clients are not re-nudged (admin can manually re-open a specific client) | — |

**Retired-but-answered rendering.** Retired forms/questions that a given client
has a stored value for still show — **read-only, labeled "Previously
answered"** — on *both* the client wizard and the team Forms tab
(`project-forms-tab.tsx`). They render in their original section if it's still
active, otherwise collected into a read-only "Previously answered" section at
the end. New clients and clients without a value never see them. This is why
delete-with-data is a retire (definition retained for its label), not a purge.

**Impact warning.** Every delete runs an impact query first and shows counts
before confirm — e.g. *"3 clients hold this offering · 12 saved answers will be
retired — delete anyway?"* — and the outcome (purge vs retire) follows the table
above based on those counts.

## Migration & seed

1. **Schema migration** — add the five tables + `Question.type` enum; change
   `ClientService.code` and `ServicePackageConfig.code` from `ServiceCode` enum
   to `String` (values preserved). Drop the `ServiceCode` enum last.
2. **Seed migration** — a data migration reads today's constants
   (`SERVICE_META`, `SERVICE_PACKAGES`, `COMMON_STEPS`, all `StepDef`/`FieldDef`)
   and inserts `ServiceGroup` / `Offering` / `FormSection` / `Question` /
   `OfferingSection` rows **with identical keys**. Because
   `OnboardingStepState`, `ClientService`, and `ServicePackageConfig` reference
   those exact keys, there is **zero answer/plan migration** — existing data
   just keeps resolving.
3. **Code cleanup** — the constant *data* is removed from `catalog.ts` (types +
   resolvers stay). `loadCatalog()` now sources everything from the tables.

Shared-step identity (e.g. `SEARCH_CONSOLE_ACCESS`, `LOCAL_PRESENCE_STEP` reused
across offerings) is preserved by making them single `FormSection` rows attached
to multiple offerings via `OfferingSection` — the dedup-by-key behavior is
identical to today's shared-const references.

## Provisioning interplay

`ServicePackageConfig` stays keyed by `(groupKey, offeringKey)` strings — still
valid. New offerings created in the builder need a Service-Setup mapping to
auto-provision boards/Drive (same requirement as today; graceful no-op until
mapped). `section-complete` resolves the group for a completed step from the
loaded catalog (retired sections are excluded from the active resolution, so a
retired form never blocks or triggers provisioning).

## Scope

**In (v1):** full CRUD + reorder on groups/offerings/forms/questions; move forms
between offerings; per-offering price/cadence; the 9 field types; retire-vs-purge
delete with impact warning; retired-but-answered read-only rendering on wizard +
Forms tab; live preview; `link` + front-page projection preserved as columns;
grandfathering completed clients; enum→string swap.

**Out (v1):** conditional/branching logic (flat forms only — chosen); definition
versioning/history; per-client form overrides; migrating a stored value's shape
on question-type change (kept as-is, shown read-only); localization; drag-drop
file-upload config beyond `acceptedMimeTypes`.

## Decisions (confirmed 2026-07-30)

1. **Dynamic depth** — full: groups, offerings, forms, and questions all
   admin-managed (`ServiceCode` enum → table).
2. **Delete safety** — allowed, with an impact-count warning.
3. **Field types** — full 9-type set.
4. **Branching** — none in v1 (flat forms).
5. **Delete an offering clients hold** — retire the `ClientService` rows (keep
   billing history), don't hard-delete.
6. **Add questions to a completed client's offering** — grandfather finished
   clients; don't re-nudge.
7. **Delete a field/form with data** — retire (still shows read-only for clients
   who have a value); hard-purge only when nothing references it.

## Risks / edge cases

- **Enum→string ripple** — ~19 files import `ServiceCode` from `@prisma/client`.
  Mitigated by the `type ServiceCode = string` alias + mechanical import swap;
  `tsc --noEmit` gates completeness.
- **`loadCatalog` cache staleness** — single Railway instance + `revalidateTag`
  on every mutation keeps it fresh; multi-replica would need a shared cache
  (out of scope, single-replica today).
- **Type-change on a field with many answers** — no data rewrite; old values
  render read-only. Documented in the builder warning.
- **Key collisions on create** — slug + numeric suffix; enforced unique in DB.
- **Retired shared form still answered by some, active for others** — a form
  retired globally but still attached (historically) resolves read-only only via
  the answered-keys diff, never via the active offering path.

## Testing

- Unit: `resolveSteps` / `resolveStepGroups` / `resolveRetiredAnsweredSteps` /
  `section-complete` against a synthetic in-memory `Catalog` (no DB) — mirrors
  the existing `catalog.test.ts` / `section-complete.test.ts` structure.
- Unit: `parseServiceSelections` validating against a catalog snapshot.
- Seed-migration parity test: assert every current constant key is present in
  the seeded rows (no key dropped).
- Delete-rule test: purge-when-zero vs retire-when-answered branching.

## Affected files (indicative)

- `prisma/schema.prisma` + migrations (5 tables, `Question.type` enum, enum→string).
- `src/lib/onboarding/catalog.ts` (DB-backed `loadCatalog`, pure resolvers gain
  `catalog` arg, retired-answered helper, `type ServiceCode = string`).
- `src/lib/onboarding/services.ts` (`parseServiceSelections` validates vs catalog).
- `src/lib/provisioning/section-complete.ts` (takes resolved groups/catalog in).
- `src/actions/onboarding.ts`, `src/actions/service-config.ts`,
  `src/actions/clients.ts` (load catalog; string codes).
- `src/components/onboarding/OnboardingWizard.tsx` +
  `src/components/project/project-forms-tab.tsx` (render retired-answered
  read-only).
- The ~19 `ServiceCode`-importing files (mechanical import swap).
- NEW: builder actions + UI under `/templates` "Onboarding" tab.
- API/MCP `set_project_services` validation path.
```
