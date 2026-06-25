# Client Service Plans + Self-Serve "Add a Service"

Date: 2026-06-26
Status: approved (design), implementation pending
Builds on: `docs/client-onboarding.md` (the existing onboarding + provisioning feature)

## Problem / intent

The team-only service picker (Project Settings → Onboarding Services) is a
**reconciliation** tool for projects that already exist. Going forward, clients
themselves will want to **add new services**. When a client adds one:

1. That service's onboarding form is attached to their wizard immediately.
2. The service is recorded as **pending payment** (Stripe comes later — not now).

Each service also needs **plan details**: a status, a billing cadence, and a
last-paid date. Examples the user gave:

- SEO → Active → Monthly → last paid `<date>`
- Website → Paid → One-time
- LSA → Pending → Monthly (newly requested)

## Decisions locked in brainstorming

- **Billing model = Model B** (request → team handles money). No in-app checkout
  in v1. Stripe is the explicit end goal but **deferred** — build onboarding first.
- **Approach A** — extend the existing `ProjectService` row in place; no new table.
- **Cadence is fixed per service** (a property of the service, not per-client) →
  stored in the catalog, derived everywhere, **not** a DB column.
- **"New" is not a separate field** — a `PENDING` service *is* the newly-requested one.
- Payment status **never gates** filling or finishing onboarding steps.

## 1 · Data model (`prisma/schema.prisma` + migration)

```prisma
enum BillingStatus {
  PENDING    // requested, awaiting payment — the "new" service
  ACTIVE     // currently paying (recurring)
  PAID       // one-time, fully paid
  CANCELED   // stopped
}

model ProjectService {
  // existing: id, projectId, code, createdAt, project relation, @@unique([projectId, code])
  billingStatus     BillingStatus @default(ACTIVE)
  lastPaidAt        DateTime?
  requestedByClient Boolean       @default(false)
}
```

- Default `ACTIVE` so **n8n-provisioned purchases and team-picker adds come in
  Active automatically** (they represent real/live purchases). Only the client
  self-add path writes `PENDING`.
- **Migration backfill:** set existing rows of one-time codes (`WEB_DESIGN`,
  `BRAND_LOGO`) to `PAID`; leave the rest `ACTIVE`. `lastPaidAt` stays null
  (historically unknown) — team fills during reconciliation.
- Migration name: `add_service_billing` (additive + nullable + defaulted = safe
  on the shared VPS DB). Create with `prisma migrate dev`; the laptop/prod path
  is `prisma migrate deploy`.

## 2 · Cadence in the catalog (`src/lib/onboarding/catalog.ts`)

```ts
export type BillingCadence = "MONTHLY" | "ONE_TIME";
// SERVICE_META gains `cadence`:
//   MONTHLY: SEO, LOCAL_SEO, GBP, PPC_GOOGLE, LSA, META_ADS
//   ONE_TIME: WEB_DESIGN, BRAND_LOGO
export function serviceCadence(code: ServiceCode): BillingCadence;
```

## 3 · Client self-serve "Add a service"

New CLIENT-safe server action in `src/actions/onboarding.ts`:

```
addClientService(projectId, code):
  - requireOnboardingAccess(projectId)         // CLIENT must be linked; team allowed too
  - if a row for (projectId, code) exists:
      - CANCELED → flip to PENDING + requestedByClient=true (no unique-constraint error)
      - otherwise → reject "already on your plan"
  - else create ProjectService { billingStatus: PENDING, requestedByClient: true }
  - REOPEN onboarding if already completed: ProjectOnboarding.completedAt = null,
    recompute progressPct (new service's steps are PENDING) → "Resume setup" banner returns
  - notify team in-app (Notification type "PROJECT_UPDATED",
    "<project>: client added <Service> — pending payment")
  - logActivity (reuse a service-added activity type)
  - revalidate dashboard + onboarding; return { ok, redirectTo: /projects/[id]/onboarding }
```

UI:
- **`AddServiceDialog`** (client) — lists services in `SERVICE_META` the project
  does **not** already have (any non-canceled status), each showing label · blurb
  · cadence. Pick one → confirm → calls `addClientService` → routes to the wizard.

`resolveSteps()` is unchanged: it already reads whatever `ProjectService` rows
exist regardless of `billingStatus`, so the pending service's steps appear in the
wizard with no wizard changes.

## 4 · Plan details display

### Client — read-only "Your plan" card
- New `ClientPlanCard` mounted in the CLIENT branch of `dashboard/page.tsx`
  (one per project when the client is on several).
- Rows: service label · **status badge** · cadence chip · last-paid date.
  Badges: `PENDING` amber "Pending payment", `ACTIVE` emerald "Active", `PAID`
  blue "Paid", `CANCELED` hidden.
- Footer: **"Add a service"** button → `AddServiceDialog`.
- Backed by a new read action `getClientPlan(projectId)` (client-scoped via
  `clientUsers`).

### Team — upgraded `ProjectServicesPanel` (reconciliation)
- The toggle-grid becomes a **management table**. Per current service:
  cadence (read-only) · **status `<select>`** (PENDING/ACTIVE/PAID/CANCELED) ·
  **last-paid date input** · remove. Plus an add control for services not yet present.
- Membership add/remove stays in `setProjectServices` (new rows default ACTIVE).
- Per-row billing edits via a new `updateServiceBilling(projectId, code,
  { billingStatus, lastPaidAt })` (team-only via `requireServiceManageAccess`).

## 5 · n8n / external API

**No change required.** New rows default `ACTIVE`, which correctly models a real
purchase. (Optional future: let the provisioning payload pass `billingStatus` /
`lastPaidAt` — out of scope here.)

## 6 · Stripe seam (future — documented, not built)

`billingStatus` + `lastPaidAt` are exactly the fields Stripe webhooks will flip
(`checkout.session.completed` → ACTIVE/PAID + `lastPaidAt`; `invoice.paid` →
`lastPaidAt`; subscription canceled → CANCELED). Add `stripeSubscriptionId` /
`stripeCustomerId` to the same row when that lands.

## Files touched

| Area | Path |
|------|------|
| Enum + columns + migration/backfill | `prisma/schema.prisma`, new migration |
| Cadence in catalog | `src/lib/onboarding/catalog.ts` |
| Actions (add/update/read) | `src/actions/onboarding.ts` |
| Client add dialog | `src/components/onboarding/AddServiceDialog.tsx` (new) |
| Client plan card | `src/components/dashboard/ClientPlanCard.tsx` (new) |
| Mount on home | `src/app/(dashboard)/dashboard/page.tsx` |
| Team picker → table | `src/components/project/project-services-panel.tsx` |
| Activity constant | `src/lib/activity.ts` (`SERVICE_ADDED`) |

## Verification

- `npx prisma validate`, `npx tsc --noEmit`, `npm run lint`.
- Manual (light + dark): as a CLIENT, open "Your plan" → "Add a service" → pick
  one → land in wizard with the new steps → fill/finish. Confirm the service shows
  `PENDING` for the client and the team gets the in-app notification.
- As team, Project Settings → set a service ACTIVE + last-paid date → confirm the
  client's plan card reflects it.
- Scoping: a CLIENT can only add/see services on their own linked project.

## Out of scope (v1)

In-app payment/checkout (Stripe); billing history / invoices; per-client cadence
override; email/Discord notification on service-add (in-app only); retroactive
cleanup of pre-existing duplicate projects.
```

