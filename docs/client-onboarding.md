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
    Client pays → n8n calls POST /api/ext/projects { services:[...] }
    → Project (status=ONBOARDING) + ProjectService rows + CLIENT account + welcome email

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

- `enum ServiceCode { SEO LOCAL_SEO GBP PPC_GOOGLE LSA META_ADS WEB_DESIGN BRAND_LOGO }`
- `ProjectService` — one row per (project, service); `@@unique([projectId, code])` for idempotent n8n upserts.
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

## Known gap / next step

Nothing in the app **writes** `ProjectService` except the n8n API — there is no
in-app admin UI to set a project's services. Add a service picker to Project
Settings so onboarding can be configured without SQL/n8n.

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
