# Admin-only Billing surface + dedicated financial page

**Date:** 2026-07-04
**Status:** Approved (design) — pending implementation plan
**Author:** Jom + Claude

## Problem

Live Stripe billing data (MRR, last payment, next invoice, past-due amounts) currently renders in the expanded row of the Clients page (`/analytics/clients`, [`ClientsTable.tsx`](../../../src/components/analytics/clients/ClientsTable.tsx)). That page is gated by `requireAdminOrManager()`, which per [`src/lib/agents/auth.ts`](../../../src/lib/agents/auth.ts) admits **any internal team role (ADMIN / MANAGER / MEMBER)**. So non-admins see sensitive financial figures — not the standard for SaaS billing surfaces.

We also want a proper place to **optimize company financials**: a portfolio view of revenue and past-due, per-client drill-down, and the ability to **send an invoice** (which doubles as the on-ramp for migrating clients onto Stripe).

## Context: Stripe migration in progress

Most clients are **not yet on Stripe** — billing is still managed via spreadsheet + Gmail invoices. The design must degrade gracefully:

- Clients **with** a linked Stripe customer → live Stripe data.
- Clients **without** → a "Not on Stripe" state plus their manually-entered billing status (the existing `billing` rollup from `ProjectService`), and they remain actionable (Send invoice onboards them).

**Reconciling historical sheet/Gmail invoices is explicitly out of scope for this iteration.** `ClientAccount.stripeCustomerId` already exists, so linking clients later is trivial and nothing here blocks it.

## Access model (two-tier)

| Surface | ADMIN | MANAGER | MEMBER | CLIENT |
|---|---|---|---|---|
| Coarse "Paying" status pill on Clients page | ✅ | ✅ | ✅ | ❌ (can't reach page) |
| "Paying" stat tile + filter on Clients page | ✅ | ✅ | ✅ | ❌ |
| Money figures (MRR, invoice amounts, past-due $, full billing detail) | ✅ | ❌ | ❌ | ❌ |
| Dedicated `/analytics/billing` page (portfolio KPIs + drill-down) | ✅ | ❌ | ❌ | ❌ |
| Send invoice | ✅ | ❌ | ❌ | ❌ |

**Rationale:** everyone on the team should know whether a client is still paying (do we keep working the account?), but the actual revenue numbers and billing management are admin-only.

**Critical guarantee:** money figures are **never fetched or serialized** for non-admin viewers — the gate is server-side in the data loader, not a CSS/client hide. Amounts must not cross the wire to a non-admin browser.

### Coarse pill vs. figures

The `LiveBillingDetail` type ([`src/lib/stripe/types.ts`](../../../src/lib/stripe/types.ts)) carries both a `status` enum (`PAYING | PAST_DUE | LAPSED | CANCELED`) and money fields (`mrrCents`, `lastPaymentCents`, `nextInvoiceAt`, `pastDueCents`). The split:

- **Coarse pill** = just the `status` string (+ a "Not on Stripe" state derived when `stripeCustomerId` is null but a manual `billing` rollup exists). Safe for all internal roles.
- **Figures** = everything else in `LiveBillingDetail`. ADMIN only.

## Component 1 — Clients page changes (`/analytics/clients`)

**Data loader (`listClientAccounts` in [`src/actions/clients.ts`](../../../src/actions/clients.ts)):**
- Resolve the viewer's role (the `requireAdminOrManager()` call already returns it).
- Always compute the **coarse pill status** for every row (from live Stripe `status` when linked, else a "Not on Stripe"/manual status).
- When role **≠ ADMIN**, return `liveBilling: null` (no money fields) — but preserve the coarse status via a new lightweight field so the pill still renders. Options: add `billingStatusCoarse: LiveBillingStatus | "NOT_ON_STRIPE" | null` to `ClientAccountWithProject`, populated for all roles; keep `liveBilling` (full detail) admin-only.

**UI ([`ClientsAdminView`](../../../src/components/analytics/clients/ClientsAdminView.tsx) + [`ClientsTable`](../../../src/components/analytics/clients/ClientsTable.tsx)):**
- Pass an `isAdmin` flag down from the page (server component).
- **Pill:** render for all roles from `billingStatusCoarse`.
- **"Paying" stat tile + filter:** stay visible to all (coarse counts, no amounts). The `stats.paying` count is derived from the coarse status, so it works without figures.
- **Expanded billing figures section** (the block at [`ClientsTable.tsx:382`](../../../src/components/analytics/clients/ClientsTable.tsx#L382)): render **only when `isAdmin`**. Add a **"View full billing →"** link (admin only) to `/analytics/billing?client=<clientAccountId>`.
- For admins, the pill itself also links to the drill-down.

## Component 2 — Dedicated billing page (`/analytics/billing`, ADMIN only)

New route `src/app/(dashboard)/analytics/billing/page.tsx` + `loading.tsx`. Guarded by `requireAdmin()`. Sidebar gets an admin-only "Billing" item under the Analytics group.

Three zones:

**A) Portfolio overview (top):** KPI tiles — Total MRR, ARR (MRR × 12), active subscriptions count, past-due total ($), # delinquent clients. Aggregated across all Stripe-linked clients by reusing `getAccountSnapshot()` + `deriveBillingStatus()` (same batched ~10-min cache). New helper `src/lib/stripe/portfolio.ts` sums the per-client `LiveBillingDetail`s.

**B) Per-client billing table:** every `ClientAccount` — client name, status pill, MRR, past-due, next invoice, last payment. Sortable by MRR / past-due. Non-Stripe rows show "Not on Stripe" + manual status, still row-clickable. Row click → drill-down.

**C) Per-client drill-down (the `?client=<id>` deep-link target):** full detail for one client — all subscriptions (amount, interval, next renewal), full invoice history (date, amount, status, hosted-invoice URL), delinquency flag, next invoice. Hosts the **Send invoice** button and read-only **"Open in Stripe"** links (customer + invoices) as an escape hatch.

The drill-down is a deep-linkable detail view driven by the `?client=` searchParam (not an ephemeral sheet), so links from the Clients page and elsewhere resolve directly to a client's billing.

## Component 3 — Send invoice (the one write path)

New lib `src/lib/stripe/invoice.ts` + server action `sendClientInvoice(clientAccountId, lineItems, opts)` in [`src/actions/stripe.ts`](../../../src/actions/stripe.ts). UI: `SendInvoiceModal` opened from the drill-down.

**Inputs:** line items (`{ description, amountCents }`, repeatable), optional `dueDate`, optional `memo`.

**Flow:**
1. `requireAdmin()`.
2. Resolve Stripe customer: if `ClientAccount.stripeCustomerId` set → use it. **Else create a Stripe customer** from the ClientAccount's `businessName` / `contactEmail`, and **persist `stripeCustomerId` back** to the row (migration on-ramp — sending the first invoice links the client to Stripe).
3. `invoiceItems.create` per line item → `invoices.create` with `collection_method: "send_invoice"` + `days_until_due` (from `dueDate`, default e.g. 7) → `invoices.finalizeInvoice` → `invoices.sendInvoice`. Stripe emails the hosted invoice; client pays online.
4. Use a Stripe **idempotency key** to prevent accidental double-send.
5. **Bust that customer's snapshot cache** so the new invoice appears immediately in the drill-down.
6. Return the hosted-invoice URL for confirmation in the modal.

**Note:** the existing `STRIPE_SECRET_KEY` can already write — the "read-only" description in CLAUDE.md was a usage choice, not a key limitation. No new env var needed. (`STRIPE_WEBHOOK_SECRET` remains reserved/unused.)

**Guardrails:** validate amounts > 0 and at least one line item server-side; surface Stripe errors inline in the modal; log a record of the send (reuse an activity/audit pattern if one fits, else a minimal log line).

## Error handling

- Stripe unconfigured (`isStripeConfigured()` false) → billing page renders a "Stripe not configured" banner; Clients page shows only manual/"Not on Stripe" statuses (existing behavior).
- Non-admin hitting `/analytics/billing` directly → `requireAdmin()` throws Forbidden.
- Send invoice failure → no partial state persisted beyond a possibly-created customer (which is fine to keep — it's a valid link); error surfaced to the admin.

## Testing

- **Unit — invoice send helper:** customer-reuse vs. customer-create branch; line-item → Stripe payload mapping; idempotency key present; `stripeCustomerId` persisted on create.
- **Unit — portfolio aggregation:** MRR/ARR/past-due/delinquent sums across a mix of paying / past-due / non-Stripe clients.
- **Guard test:** `listClientAccounts` returns `liveBilling: null` (no figures) for a non-admin viewer while still populating the coarse pill status.

## Touch list

**New:**
- `src/app/(dashboard)/analytics/billing/page.tsx`, `loading.tsx`
- `src/components/analytics/billing/{BillingDashboardView,BillingKpis,BillingClientsTable,ClientBillingDetail,SendInvoiceModal}.tsx`
- `src/lib/stripe/invoice.ts` (send-invoice write path)
- `src/lib/stripe/portfolio.ts` (KPI aggregation)

**Edit:**
- `src/actions/clients.ts` — role-gate `liveBilling`; add coarse `billingStatusCoarse`
- `src/actions/stripe.ts` — `sendClientInvoice`, `getBillingPortfolio`, `getClientBillingDetail`
- `src/components/analytics/clients/ClientsAdminView.tsx` + `ClientsTable.tsx` — `isAdmin` flag; pill for all, figures + deep-link admin-only
- `src/components/shared/sidebar.tsx` — admin-only "Billing" nav item under Analytics

## Out of scope (this iteration)

- Reconciling historical spreadsheet/Gmail invoices for non-Stripe clients (deferred; `stripeCustomerId` already supports linking later).
- Stripe webhooks / real-time push (`STRIPE_WEBHOOK_SECRET` stays reserved).
- Recurring subscription setup, refunds, retry-payment, void — only one-off invoice send is in scope.
- CLIENT-facing billing/plan changes (the existing `/plan` surface is untouched).
