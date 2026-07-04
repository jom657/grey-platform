# Live Stripe Billing Status on the Clients Page

Date: 2026-07-04
Status: approved (design), implementation pending
Builds on: `docs/superpowers/specs/2026-06-26-client-service-plans-design.md` (the
existing `ClientService.billingStatus` / `lastPaidAt` model + documented "Stripe seam")

## Problem / intent

The Clients Page (`/analytics/clients`, rendered by
`src/components/analytics/clients/ClientsTable.tsx`) already shows a billing pill
per client and per-service, driven by `ClientService.billingStatus` +
`lastPaidAt`. Those fields are set **manually** by the team today.

We want the pill to reflect **live Stripe state** — is this client actually
paying right now — without hand-maintenance.

## Stripe reality (verified with the user)

A **mix**, so any design must handle both:

- **9 active subscriptions** (recurring): Richard Brown $2,597/mo, Adam Piana
  $1,997/mo, Jonathan Avila $1,000/mo, Jimmy $797/mo, Uldi $600/mo, Jay Solomon
  $450/mo, Armando $400/**wk**, Jorge Bajo $397/mo, Josh Carroll $397/mo.
- **57 standalone invoices** (manual/ad-hoc, no subscription object) across **22
  total customers**. The majority of billing history is one-off invoices.

Implication: a pure subscription check would mark most clients "not paying" —
wrong. Status must combine subscription state **and** invoice recency.

## Decisions locked in brainstorming

- **Mapping = hybrid (Q2=C).** Store `stripeCustomerId` on `ClientAccount`.
  Auto-suggest a match by email/name; admin confirms; manual override always
  available. (~22 customers = cheap one-time setup.)
- **Sync = on-demand pull, cached (Q3=B).** Live Stripe read on page view,
  cached in-process. Webhooks deferred but seam kept clean.
- **"Paying" = combined signal (Q4=C).** Subscription status if one exists;
  otherwise invoice recency; explicit **past-due** override whenever any open
  invoice is overdue (lean on Stripe's native `Customer.delinquent`).
- **Recency window = single fixed ~35 days (Q5=A)**, a tunable constant. All
  clients bill weekly or monthly, so one threshold is safe.
- **Display = pill + expanded-row summary (Q6=B).** Live pill on every row;
  MRR / last payment / next invoice / past-due amount on expand. No full
  per-invoice panel in v1.

Research (ClientPlug agency dashboards + Stripe's own status model) confirmed
this shape: a scannable per-client status across the roster, dollar detail one
click away, using the canonical active / past-due / churned vocabulary. It also
surfaced that **`Customer.delinquent`** gives us a free native past-due signal
that works for invoice-only customers, not just subscriptions.

## 1 · Config & data model

- **Env:** `STRIPE_SECRET_KEY` (required to enable). `STRIPE_WEBHOOK_SECRET`
  reserved for the future webhook phase — unused in v1. When
  `STRIPE_SECRET_KEY` is unset the feature is a **silent no-op**: the page falls
  back to today's manual pills. Mirrors the `MAGNET_DATABASE_URL` /
  `PAGESPEED_API_KEY` "not configured" pattern.
- **Schema** (`prisma/schema.prisma`): one nullable column on `ClientAccount`:

  ```prisma
  model ClientAccount {
    // ...existing fields...
    stripeCustomerId String?
    // @@index([stripeCustomerId])
  }
  ```

  The live status is **derived on read, never stored** in v1 — no snapshot
  table. Migration name: `add_client_stripe_customer` (additive + nullable =
  safe on the shared VPS DB; `prisma migrate dev` locally, `migrate deploy` in
  prod).

## 2 · Stripe sync layer (`src/lib/stripe/`)

- **`client.ts`** — singleton Stripe SDK client keyed off `STRIPE_SECRET_KEY`.
  Export `isStripeConfigured()`.
- **`snapshot.ts`** — the core. **One batched account-wide read**, NOT 22
  per-customer calls. Cached in-process ~10 min (same approach as the
  LSA/Bing/PageSpeed caches; fine on a single Railway instance):
  - `subscriptions.list({ status: "all", limit: 100 })` → index by customer
  - `invoices.list({ limit: 100 })` → bucket recent invoices by customer
    (comfortably covers the 57)
  - `customers.list({ limit: 100 })` for the native `delinquent` flag
  - Returns `Map<stripeCustomerId, StripeCustomerSnapshot>`.
- **`derive.ts`** — pure `deriveBillingStatus(snapshot, now)` implementing the
  combined logic:
  - active/trialing subscription → **PAYING**
  - `past_due`/`unpaid` subscription, OR `delinquent`, OR any overdue open
    invoice → **PAST_DUE**
  - no subscription but a `paid` invoice within `RECENCY_WINDOW_DAYS` (35) →
    **PAYING** (one-off)
  - canceled subscription, or no paid invoice within the window → **LAPSED**
  - Also computes expanded-row fields: `mrrCents`, `lastPaymentAt`,
    `lastPaymentCents`, `nextInvoiceAt`, `pastDueCents`.
  - Kept **pure** so the future webhook path reuses it verbatim.
- **`types.ts`** — `StripeCustomerSnapshot`, `LiveBillingStatus`
  (`PAYING | PAST_DUE | LAPSED | CANCELED`), `LiveBillingDetail`.

## 3 · Mapping UI — hybrid link

- **`src/actions/stripe.ts`** (all `requireAdminOrManager()`):
  - `listStripeCustomers()` → `{ id, name, email, delinquent }[]`
  - `suggestStripeMatches()` → best match per unlinked `ClientAccount`
    (`contactEmail` exact first, then fuzzy business-name)
  - `setClientStripeCustomer(clientAccountId, stripeCustomerId | null)` →
    persists the link, revalidates `/analytics/clients`.
- **`StripeCustomerPicker.tsx`** — popover combobox in the shape of the existing
  `CrmLocationPicker` / `MagnetClientPicker`: searchable customer list, the
  auto-suggested match pre-highlighted, admin confirms or overrides, unlink
  action. Mounted in the expanded row's Billing section.

## 4 · Clients Page display

- **Row pill:** when a client has a `stripeCustomerId` AND Stripe is configured,
  the primary billing pill reflects the **live derived status** with an "as of"
  freshness hint. Unlinked clients keep today's manual per-service rollup.
  `BillingPill` gains the new variants (PAYING / PAST_DUE / LAPSED) mapped onto
  the existing color language (emerald / rose / amber; CANCELED gray).
- **Expanded row — new "Billing (Stripe)" section** (a new block in the existing
  multi-column flow in `ClientsTable.tsx`): MRR, last payment (amount + date),
  next invoice / renewal date, past-due amount if any, a "View in Stripe" deep
  link (`https://dashboard.stripe.com/customers/<id>`), and the
  `StripeCustomerPicker` for (re)linking. Manual per-service pills stay beneath
  for granularity / ad-hoc clients.
- **Wiring:** `src/actions/clients.ts` folds the batched snapshot into
  `ClientAccountWithProject` (new optional `liveBilling: LiveBillingDetail |
  null`). One snapshot fetch per page render serves all rows.

## 5 · Error handling & seams

- Stripe unreachable / key missing → catch + log, fall back to manual pills.
  Never blank, never throws into the page render.
- `isStripeConfigured()` gates both the picker's visibility and the live-pill
  path.
- **Webhook seam (documented, not built):** `STRIPE_WEBHOOK_SECRET` + a future
  `POST /api/integrations/stripe/webhooks` route that verifies the Stripe
  signature and, on `invoice.paid` / `invoice.payment_failed` /
  `customer.subscription.updated|deleted`, invalidates the cache for that
  customer (and later flips a persisted status via the same `derive.ts`).
  Mirrors the GHL webhook architecture. Out of scope for v1.

## Files touched

| Area | Path |
|------|------|
| Env + config gate | `.env` docs, `src/lib/stripe/client.ts` |
| Schema + migration | `prisma/schema.prisma`, `add_client_stripe_customer` |
| Sync layer | `src/lib/stripe/{client,snapshot,derive,types}.ts` |
| Server actions | `src/actions/stripe.ts` |
| Read wiring | `src/actions/clients.ts` (`liveBilling` on `ClientAccountWithProject`) |
| Mapping UI | `src/components/analytics/clients/StripeCustomerPicker.tsx` |
| Display | `src/components/analytics/clients/ClientsTable.tsx` (pill + expanded section, `BillingPill` variants) |

## Verification

- `npx prisma validate`, `npx tsc --noEmit`, `npm run lint`.
- Manual (light + dark):
  - Link a client to a Stripe customer via the picker → pill flips to the live
    status → expand to see MRR / last payment / next invoice / past-due.
  - A subscription client (e.g. Richard Brown) reads PAYING with correct MRR.
  - An invoice-only customer with a recent paid invoice reads PAYING; one with
    nothing in 35 days reads LAPSED; one with an overdue open invoice reads
    PAST_DUE.
  - Unlinked client still shows the manual per-service pills.
  - Unset `STRIPE_SECRET_KEY` → clean fallback to manual pills, no errors.
- Scoping: all Stripe actions are `requireAdminOrManager()`.

## Out of scope (v1)

Webhooks (real-time push); per-invoice history list; in-app checkout / payment
links; DB-persisted snapshots; per-client custom recency windows; dunning /
failed-payment alerts; multi-currency normalization beyond display.
