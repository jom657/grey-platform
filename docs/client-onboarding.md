# Client Portal + Guided Onboarding

Premium in-app client experience that moves all post-payment onboarding into
MagnetOS, replacing the external multi-site funnel
(`onboarding.magnetmarketingseo.com/unified-form` → `/router` → per-service forms).

Branch: `feat/client-portal-onboarding`. Migration: `20260623103010_client_onboarding`.

## Problem this solves

1. **Messy onboarding.** Clients paid on `magnetmarketingseo.com`, then bounced
   across separate external sites to re-enter redundant info per service.
2. **Empty client view.** A new CLIENT user logged in to scattered empty panels
   with no "what do I do next" thread.

## End-to-end flow

```
1 · PROVISION (n8n, outside the app)
    Client pays → n8n calls POST /api/ext/projects { clientEmail, services:[...] }
    → Project (status=ONBOARDING) + ProjectService rows
    then PUT /api/ext/projects/{id}/client { clientEmail }
    → find-or-create CLIENT account + link to project (clientUsers) + welcome email
    Repeat purchase (same clientEmail + business name) → services merged onto
    the existing project, same projectId, NO duplicate. Same client, a
    DIFFERENT business name → a separate project (see "Idempotent provisioning")

2 · ENTER
    Magic-link login → /dashboard
    getClientOnboardingBanners() → "Resume setup" banner on top

3 · GUIDED WIZARD  (/projects/[projectId]/onboarding)
    getOnboardingState() → resolveSteps(services) from the catalog
    steps = common (basics · goals · brand) + per-service (SEO / Web / Social / Google Ads / LSA)

4 · FILL
    autosaveStep (debounced) · skipStep · completeStep → OnboardingStepState
    grant-access toggles (no passwords); file fields = paste-a-link
    skipping never finishes — only "Finish setup" does

5 · COMPLETE  (completeOnboarding)
    answers projected into ProjectOverview (team's Overview tab)
    Project.status ONBOARDING → IN_PROGRESS
    team notified in-app

6 · ONGOING
    standard client portal (snapshot · projects · analytics · "+ Request work")
```

## Data model (Prisma)

- `enum ServiceCode { SEO WEB ADS }` — broad services (SEO Services / Brand Services / Paid Ads). Priced **packages** (tiers) live in `SERVICE_PACKAGES` in `src/lib/onboarding/catalog.ts`, not the enum.
- `ProjectService` — one row per (project, service); `@@unique([projectId, code])` for idempotent n8n upserts. `packageKey String?` holds the chosen tier (e.g. `omni-presence`), validated against the catalog.
- `ProjectOnboarding` — one per project: `startedAt`, `completedAt`, cached `progressPct`.
- `OnboardingStepState` — per-step `status` (PENDING/IN_PROGRESS/SKIPPED/COMPLETED) + autosaved `answers` JSON; `@@unique([onboardingId, stepKey])`.

In-flight answers live in `OnboardingStepState.answers`; on completion they
project into `ProjectOverview` (`sectionData.frontPage` + brand columns) so the
team's existing Overview tab renders them with no new team-side UI.

## Key files

| Area | Path |
|------|------|
| Step catalog (config-driven form) | `src/lib/onboarding/catalog.ts` |
| Service code parse/upsert helper | `src/lib/onboarding/services.ts` |
| Onboarding server actions | `src/actions/onboarding.ts` |
| Wizard UI | `src/components/onboarding/{OnboardingWizard,StepFields}.tsx` |
| Wizard route | `src/app/(dashboard)/projects/[projectId]/onboarding/page.tsx` |
| n8n intake (services) | `src/app/api/ext/projects/route.ts`, `src/app/api/ext/projects/[projectId]/services/route.ts` |
| n8n client assignment | `src/app/api/ext/projects/[projectId]/client/route.ts` (PUT assign / GET / DELETE) |
| In-app service picker | `src/components/project/project-services-panel.tsx` (mounted in Project Settings) |
| Resume banner + Request-work | `src/app/(dashboard)/dashboard/page.tsx`, `src/actions/client-home.ts`, `src/components/dashboard/ClientRequestLauncher.tsx` |
| Access guard alias | `src/lib/role-guards.ts` (`requireOnboardingAccess`) |
| API docs | `MM-Task-Tracker.md`, `src/components/admin/api-docs-content.tsx` |

## The onboarding form (catalog)

Config-driven — edit `catalog.ts`, no component changes. `COMMON_STEPS` are shown
to everyone; `SERVICE_STEPS[code]` add the fields unique to each purchased service.
The per-service steps mirror the agency's external forms (`/seo`, `/web`, `/fb`,
`/google`, `/lsa`). Field types: `text | textarea | url | select | multiselect |
boolean | date | file | grant-access`. `stepKey`/field `key` are stable — never
rename once data exists.

## Deliberate v1 scope decisions

- **No credentials/passwords.** Every login the external forms collected became a
  `grant-access` toggle (add our email as a manager) + access-notes textarea.
  Capturing logins would need an encrypted vault (deferred).
- **File fields = paste-a-link** (logo, insurance, photos…). Direct binary upload deferred.
- **Completion notify = in-app only.** A dedicated completion email (new EmailType
  + template) was deferred.

## In-app service picker

Project Settings → **Onboarding Services** card (`ProjectServicesPanel`) lets the
team set a project's purchased services without SQL/n8n. Team-only — `ADMIN`/
`MANAGER` can manage any project, a `MEMBER` only one they own/belong to; CLIENT
users are rejected. Backed by `getProjectServices` / `setProjectServices` in
`src/actions/onboarding.ts` (the only in-app **writer** of `ProjectService`; the
n8n `PUT .../services` route still does idempotent add-only upserts). Labels/
blurbs come from `SERVICE_META` in `catalog.ts`.

Save semantics: the selection is the full target set — deselecting removes that
`ProjectService` row, selecting adds it. Already-answered `OnboardingStepState`
rows for a removed service are **not** deleted (orphaned answers reappear if the
service is re-added). Onboarding `progressPct` is recomputed on save when an
incomplete onboarding row exists, since the resolved step count changes.

## Idempotent provisioning (no duplicate projects)

A client may own **multiple projects — one per distinct business name**. So dedup
is keyed on the **compound** `(client email, business name)`, not email alone.
Two columns on `Project` (migration `20260624000000_add_project_client_dedup`):

- `clientEmail` — nullable, **non-unique** tag (normalized lowercase+trim); the
  denormalized "who's the client". Authoritative linkage is `clientUsers`.
- `clientDedupKey` — nullable, **`@unique`**, `<normEmail>::<normName>` where the
  name is lowercased + whitespace-collapsed. Built by `buildClientDedupKey` in
  `src/lib/onboarding/services.ts`.

`POST /api/ext/projects` behavior:

- **New (client, business)** → no row matches the key → project created with both
  columns set, `201 { created: true }`.
- **Repeat purchase, same business** → key matches → new `services` merge via
  `addProjectServices` onto the existing project, **same** `projectId`,
  `200 { created: false }`. The wizard re-resolves to include the new service's
  steps; the resume banner returns the client to the same onboarding.
- **Same client, different business name** → different key → a **separate**
  project is created (intended — one client, many projects).
- **Concurrent double-fire** → one loses the unique-index insert (`P2002`); the
  route catches it and falls through to the merge path, so the retry is safe.

Email alone is too coarse (blocks a client's second business); name alone is
unreliable (clients type it differently each form — "Bloom Roofing LLC" vs
"Bloom Roofing"). The compound key collapses true duplicates (same client + same
name) while allowing genuinely separate businesses. n8n must send `clientEmail`
on every provisioning call; omitting it falls back to legacy create-always.

This is **prevention only** — it stops *new* duplicates. Pre-existing duplicate
projects (created before this shipped) are not retroactively merged; consolidate
those manually (or build a one-off merge tool — deferred).

### Assigning the client to the project

`PUT /api/ext/projects/[projectId]/client { clientEmail, name? }` is the n8n call
that links the paying client to their project. It (1) stamps `Project.clientEmail`
+ the compound `clientDedupKey` (from the email and the project's name) and (2)
finds-or-creates the CLIENT `User` for that email and connects it to
`Project.clientUsers` — which is what actually surfaces the project in the
client's portal + the "Resume setup" banner. Password stays null (magic-link
login). Idempotent re-link; `GET` reads the current assignment, `DELETE ?email=`
unlinks (clearing both columns). Conflicts: this client already has a *different*
project with the **same business name** → `409` with that `projectId` (a
different name is fine — one client, many projects); email owned by a non-CLIENT
(team) account → `409`. Route: `src/app/api/ext/projects/[projectId]/client/route.ts`.

### Next step

A dedicated completion email (new `EmailType` + template) is still deferred —
completion notifies the team in-app only.

## Session handoff (2026-06-25) — for continuing on another machine

This session continued the feature on `main` (the branch is already merged). All
work below is **committed but NOT pushed** unless you push it. Everything
typechecks (`npx tsc --noEmit`) and lints clean.

### ⚠️ Do this first on the other machine

1. **Pull** the branch you committed to (`main` unless told otherwise).
2. **Deploy the migration** — the new columns don't exist in the DB yet:
   ```bash
   npx prisma generate
   npx prisma migrate deploy   # NOT migrate dev — dev/prod share one VPS DB
   ```
   Migration: `20260624000000_add_project_client_dedup` (adds
   `Project.clientEmail` non-unique + `Project.clientDedupKey` unique). Until
   this runs, the provisioning + client routes throw at runtime.

### What shipped this session

1. **In-app service picker** (Project Settings → "Onboarding Services") — closes
   the original "no in-app way to set services" gap. Files:
   `src/components/project/project-services-panel.tsx`,
   `getProjectServices`/`setProjectServices` + `requireServiceManageAccess` in
   `src/actions/onboarding.ts`, `SERVICE_META` in `catalog.ts`. See "In-app
   service picker" above.
2. **Idempotent provisioning** (no duplicate projects) — compound dedup key
   `(clientEmail, business name)`. One client can own many projects, one per
   distinct business name. See "Idempotent provisioning" above. Files:
   `schema.prisma` (`clientEmail` + `clientDedupKey`), migration above,
   `buildClientDedupKey`/`normalizeClientEmail` in `lib/onboarding/services.ts`,
   `POST /api/ext/projects/route.ts`.
3. **Assign-client endpoint + shared helper** — `PUT/GET/DELETE
   /api/ext/projects/[id]/client`. Core logic in
   `src/lib/onboarding/assign-client.ts` (`assignClientToProject` +
   `ClientAssignValidationError`), reused by the REST route. Find-or-creates the
   CLIENT user (magic-link, no password) and links `clientUsers`. See "Assigning
   the client to the project" above.
4. **MCP tools** (now 24 total) — `assign_project_client`,
   `set_project_services`, `list_project_services` in `src/app/api/mcp/route.ts`,
   reusing the same shared helpers as the REST routes. Count + grid bumped in
   `src/components/admin/api-docs-content.tsx`; tool list updated in `CLAUDE.md`.
5. **Docs** — `MM-Task-Tracker.md` (REST reference), `api-docs-content.tsx`
   (in-app cards + workflow steps 1/1a/1b), this file.

### Provisioning flow n8n should follow

```
POST /api/ext/projects { name, ownerId, clientEmail, services:[...] }
  → dedup on (clientEmail, name); 201 created:true | 200 created:false (merged)
PUT  /api/ext/projects/{projectId}/client { clientEmail, name }
  → find-or-create CLIENT account + link to portal
PUT  /api/ext/projects/{projectId}/services { services:[...] }   (or set at POST)
```

### Open follow-ups (not started)

- **Pre-existing duplicate projects** (e.g. the 3 "Bloom Roofing" rows) are NOT
  retroactively merged — prevention only. Needs a one-off consolidation/merge
  pass or manual cleanup.
- **No `create_project` MCP tool** — project creation is REST-only. To expose
  the dedup-aware POST over MCP, extract its logic into a shared `src/lib/`
  helper (mirror `assign-client.ts`) and register a tool.
- **Name normalization does NOT strip suffixes** — "Bloom Roofing LLC" vs "Bloom
  Roofing" are treated as different businesses (separate projects). Revisit if
  they should dedup as the same business.
- **Completion email** still deferred (see "Next step" above).

## Service plans + client self-serve "Add a service" (2026-06-26)

Each `ProjectService` now carries billing/plan details, and clients can add new
services themselves. Design spec: `docs/superpowers/specs/2026-06-26-client-service-plans-design.md`.
Migration: `20260625163847_add_service_billing` (additive — `billingStatus` enum
default `ACTIVE`, `lastPaidAt`, `requestedByClient`; backfilled one-time codes
→ `PAID`). Run `prisma migrate deploy` + `prisma generate` on other machines.

**Service packages (2026-06-28):** the `ServiceCode` enum was collapsed from 8
codes to 3 (`SEO`/`WEB`/`ADS`) and each service gained priced packages. Migration
`service_packages` remaps old rows (`LOCAL_SEO,GBP→SEO`, `WEB_DESIGN,BRAND_LOGO→WEB`,
`PPC_GOOGLE,LSA,META_ADS→ADS`) and adds `ProjectService.packageKey`. Packages +
prices + per-package ADS onboarding steps live in `SERVICE_PACKAGES`
(`src/lib/onboarding/catalog.ts`). Plan: `docs/superpowers/plans/2026-06-28-service-packages.md`.

**Auto-provisioning (2026-07-01):** finishing onboarding auto-creates the
project's boards and copies a Drive template per purchased package. The team
maps each package at **`/templates` → Service Setup** (`ServicePackageConfig`:
ordered `templateIds` → boards, `driveTemplateFolderId` → recursive Drive copy).
`completeOnboarding` fires `enqueueProvisioning(projectId)` (BullMQ
`provisioning` queue + worker in `instrumentation.ts`; inline fallback when Redis
is down) → `provisionProject` creates each board via `createSubproject`, copies
the Drive tree via `copyDriveFolderTree`, and stamps `ProjectService.provisionedAt`
so each package provisions exactly once (a service added later provisions on its
own). Boards are name-deduped (across packages + existing subprojects); the Drive
copy is skipped if the project has no `googleDriveFolderId`. Discord is out of
scope — wired separately in n8n. Migration `20260701000000_service_provisioning`.
Spec/plan: `docs/superpowers/{specs,plans}/2026-07-01-service-package-provisioning*.md`.

**Per-service trigger (2026-07-02):** a service provisions as soon as its
onboarding *section* is fully addressed (every step COMPLETED or SKIPPED), so the
team can start on SEO while the client is still on Brand. `setStepStatus` calls
`sectionServiceToProvision` (`src/lib/provisioning/section-complete.ts`) and, when
a service group is complete, `enqueueProvisioning(projectId, [code])`;
`provisionProject(projectId, { codes })` scopes to that service. `completeOnboarding`
stays the final full sweep; `provisionedAt` keeps both paths idempotent.
Spec/plan: `docs/superpowers/{specs,plans}/2026-07-02-per-service-provisioning*.md`.

- **Cadence is fixed per service** (MONTHLY vs ONE_TIME), stored in `SERVICE_META`
  in `catalog.ts`, derived everywhere — never a DB column. `serviceCadence(code)`.
- **Billing model = "request, then we handle money"** (Model B). No in-app
  checkout in v1 — Stripe is the deferred end goal. `billingStatus` + `lastPaidAt`
  are the seam Stripe webhooks will flip later.
- **Client self-add** (`addClientService` in `src/actions/onboarding.ts`): records
  the service as `PENDING` + `requestedByClient=true` (re-activates a `CANCELED`
  row instead of erroring), **reopens a completed onboarding** so the new service's
  steps reappear and the "Resume setup" banner returns, notifies the team in-app,
  and routes the client into the wizard. `resolveSteps()` is unchanged — it reads
  whatever services exist regardless of status. Payment status never gates filling
  or finishing onboarding.
- **Client UI**: `ClientPlanCard` (read-only "Your plan" — status badge · cadence ·
  last-paid) + `AddServiceDialog`, mounted in the CLIENT branch of
  `dashboard/page.tsx` (one card per project). Canceled services hidden.
- **Team UI**: `ProjectServicesPanel` (Project Settings) upgraded from a toggle
  grid to membership toggles + a **billing table** (status `<select>` + last-paid
  date, auto-saves per row via `updateServiceBilling`). Cadence read-only. A
  "client added" pill flags `requestedByClient && PENDING` rows for follow-up.
- **n8n / ext API unchanged** — new rows default `ACTIVE`, which correctly models a
  real purchase. Only the client self-add writes `PENDING`.
- New read actions: `getClientPlan` (client-scoped), `getProjectServiceDetails`
  (team). Activity type `SERVICE_ADDED`.

## Skip handling & re-entry (2026-06-26)

Fixes the "skipped everything → 100% complete, no way back" bug. New model:

- **Progress counts COMPLETED only.** Skipping never inflates to 100%
  (`recomputeProgress` + the wizard's local tally + `completeOnboarding`).
- **The dashboard banner is a first-run nudge only** — it shows while any step is
  still *untouched* (`pending > 0` in `computeOnboardingCounts`). Once every step
  is addressed (filled or skipped) it retires, so clients aren't nagged about
  steps they chose to skip.
- **"Finish setup" converts untouched steps to SKIPPED** (`completeOnboarding`) —
  finishing means "I'm done"; nothing is left dangling, so the banner retires.
- **Persistent re-entry on `/plan`** — a "Finish your setup" card with a
  **"N skipped"** badge and a "Finish setup →" link to the wizard, shown whenever
  `completed < total`. The durable way back to fill skipped pages anytime; the
  wizard's left rail lets the client jump straight to any skipped step.
- **Team sees what's missing** — `completeOnboarding` records `skippedSteps`
  (titles) in `ProjectOverview.sectionData.onboarding` and lists them in the team
  completion notification; activity metadata carries `skipped`.
- New read action `getOnboardingSummary(projectId)` → `OnboardingCounts`
  ({total, completed, skipped, pending, completedAt}), client-accessible.

## Testing locally

Put a project into the onboarding state (you have VPS DB access):

```sql
UPDATE "Project" SET status = 'ONBOARDING' WHERE name = '<project name>';

INSERT INTO "ProjectService" (id, "projectId", code, "createdAt")
SELECT gen_random_uuid()::text, p.id, c.code, now()
FROM "Project" p
CROSS JOIN (VALUES ('SEO'::"ServiceCode"), ('PPC_GOOGLE'::"ServiceCode")) AS c(code)
WHERE p.name = '<project name>'
ON CONFLICT ("projectId", code) DO NOTHING;

-- reopen a completed test run:
UPDATE "ProjectOnboarding" SET "completedAt" = NULL, "progressPct" = 0
WHERE "projectId" = (SELECT id FROM "Project" WHERE name = '<project name>');
```

Reload as the linked CLIENT → "Resume setup" banner → wizard. Verify skip / refresh
(answers persist) / finish → answers in the project's Overview tab + team notification.
Check light + dark.
