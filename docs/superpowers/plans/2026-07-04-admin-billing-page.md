# Admin-only Billing Surface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restrict Stripe payment figures to ADMIN while keeping a coarse "Paying" pill for the whole team, and add a dedicated admin-only `/analytics/billing` page with portfolio KPIs, per-client drill-down, and one-off invoice sending.

**Architecture:** The clients loader computes a coarse billing status string for every role but only serializes money figures (`liveBilling`) for admins. A new `/analytics/billing` route (guarded by `requireAdmin()`) reuses the existing batched Stripe snapshot for portfolio KPIs and a per-client table, does an on-demand per-customer fetch for the drill-down, and owns the single write path (`sendClientInvoice`) which creates the Stripe customer on first send (migration on-ramp).

**Tech Stack:** Next.js 16 App Router (server components), React 19, TypeScript, Stripe Node SDK v22, Prisma, Jest + ts-jest (node env).

## Global Constraints

- Test runner: `npm run test` (jest, ts-jest, node env). Test files live in `__tests__/` dirs beside the code, named `*.test.ts`. Pure logic only — never import `@/lib/prisma` or `next/*` into a unit-tested module.
- Type check: `npx tsc --noEmit`. Lint: `npm run lint`. Both must pass before every commit.
- Path alias: `@/*` → `src/*`. Components PascalCase; other files kebab-case; functions camelCase.
- Money is always integer **cents** end-to-end. Never store/compute dollars as floats.
- Access rule (verbatim from spec): coarse "Paying" pill → ADMIN/MANAGER/MEMBER; money figures + `/analytics/billing` + Send invoice → **ADMIN only**. Money figures must never be fetched or serialized for non-admin viewers (server-side gate, not CSS hide).
- Admin guard: `requireAdmin()` from `@/lib/agents/auth`. Team+role read: `requireAdminOrManager()` returns `{ userId, role }`.
- Stripe access is via `getStripe()` (`@/lib/stripe/client`) which returns `Stripe | null` when unconfigured; every Stripe surface must no-op/degrade gracefully when null.
- Do NOT git-push. Commit locally only. Commit trailer: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- UI must work in both light and dark mode; reuse existing tokens/patterns (no raw `rgba(255,255,255,x)`). Reuse `BillingPill`, `AnalyticsCard`, and the `StatTile` visual pattern.

---

### Task 1: Coarse-billing helpers + role-gated clients loader

Adds a pure helper module for the coarse-status decision and figure-gating, then wires it into `listClientAccounts` / `getClientAccount` so non-admins get the pill status but no money figures.

**Files:**
- Create: `src/lib/clients/coarse-billing.ts`
- Create: `src/lib/clients/__tests__/coarse-billing.test.ts`
- Modify: `src/actions/clients.ts` (type `ClientAccountWithProject`, `withProject`, `listClientAccounts`, `getClientAccount`)

**Interfaces:**
- Consumes: `LiveBillingStatus` from `@/lib/stripe/types`; `BillingRollup`, `LiveBillingDetail` from `@/actions/clients`.
- Produces:
  - `type CoarseBillingStatus = LiveBillingStatus | "ACTIVE" | "PAID" | "PENDING"` (all strings `BillingPill` renders)
  - `coarseBillingStatus(liveStatus: LiveBillingStatus | null, manualRollup: BillingRollup): CoarseBillingStatus | null`
  - `isPayingCoarse(status: CoarseBillingStatus | null): boolean`
  - `ClientAccountWithProject` gains `billingStatusCoarse: CoarseBillingStatus | null` (present for all roles); `liveBilling` stays `LiveBillingDetail | null` but is null for non-admins.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/clients/__tests__/coarse-billing.test.ts
import { coarseBillingStatus, isPayingCoarse } from "../coarse-billing";

test("live status wins over manual rollup", () => {
  expect(coarseBillingStatus("PAST_DUE", "ACTIVE")).toBe("PAST_DUE");
});

test("falls back to manual rollup when no live status", () => {
  expect(coarseBillingStatus(null, "ACTIVE")).toBe("ACTIVE");
});

test("null when neither present", () => {
  expect(coarseBillingStatus(null, null)).toBeNull();
});

test("isPayingCoarse true for live PAYING and manual ACTIVE/PAID", () => {
  expect(isPayingCoarse("PAYING")).toBe(true);
  expect(isPayingCoarse("ACTIVE")).toBe(true);
  expect(isPayingCoarse("PAID")).toBe(true);
});

test("isPayingCoarse false for past-due/pending/null", () => {
  expect(isPayingCoarse("PAST_DUE")).toBe(false);
  expect(isPayingCoarse("PENDING")).toBe(false);
  expect(isPayingCoarse(null)).toBe(false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- coarse-billing`
Expected: FAIL — cannot find module `../coarse-billing`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/clients/coarse-billing.ts
import type { LiveBillingStatus } from "@/lib/stripe/types";

// Manual rollup values ("ACTIVE" | "PAID" | "PENDING" | "CANCELED") plus the
// live Stripe statuses — every value is a key BillingPill already styles.
export type CoarseBillingStatus =
  | LiveBillingStatus
  | "ACTIVE"
  | "PAID"
  | "PENDING";

/** Best coarse status for a client: live Stripe status wins, else the manual
 *  service-plan rollup, else null. Safe for all roles (no money in it). */
export function coarseBillingStatus(
  liveStatus: LiveBillingStatus | null,
  manualRollup: "ACTIVE" | "PAID" | "PENDING" | "CANCELED" | null
): CoarseBillingStatus | null {
  return liveStatus ?? manualRollup ?? null;
}

const PAYING = new Set<CoarseBillingStatus>(["PAYING", "ACTIVE", "PAID"]);

export function isPayingCoarse(status: CoarseBillingStatus | null): boolean {
  return status != null && PAYING.has(status);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- coarse-billing`
Expected: PASS (5 tests).

- [ ] **Step 5: Wire into the clients loader**

In `src/actions/clients.ts`:

Add import near the other lib imports:
```ts
import {
  coarseBillingStatus,
  type CoarseBillingStatus,
} from "@/lib/clients/coarse-billing";
```

Extend the exported type (add the field after `liveBilling`):
```ts
export type ClientAccountWithProject = ClientAccount & {
  linkedProject: LinkedProject;
  servicePlans: ServiceSummary[];
  billing: BillingRollup;
  liveBilling: LiveBillingDetail | null;
  billingStatusCoarse: CoarseBillingStatus | null;
};
```

Change `withProject` to gate figures and compute the coarse status:
```ts
function withProject(
  account: AccountRow,
  liveBilling: LiveBillingDetail | null = null,
  includeFigures = true
): ClientAccountWithProject {
  const { project, clientServices, ...rest } = account;
  const servicePlans = summarizeServices(clientServices);
  const billing = rollupBilling(servicePlans);
  return {
    ...rest,
    linkedProject: project ? { id: project.id, name: project.name } : null,
    servicePlans,
    billing,
    // Figures (MRR, invoice amounts, past-due $) only for admins.
    liveBilling: includeFigures ? liveBilling : null,
    // Coarse status string is safe for everyone.
    billingStatusCoarse: coarseBillingStatus(liveBilling?.status ?? null, billing),
  };
}
```

Update `listClientAccounts` to pass the role-derived flag:
```ts
export async function listClientAccounts(): Promise<ClientAccountWithProject[]> {
  const { role } = await requireAdminOrManager();
  const includeFigures = role === "ADMIN";
  const rows = await prisma.clientAccount.findMany({
    include: ACCOUNT_INCLUDE,
    orderBy: { businessName: "asc" },
  });
  const snapshot = await getAccountSnapshot();
  const now = Date.now();
  return rows.map((row) => {
    const snap = row.stripeCustomerId ? snapshot.get(row.stripeCustomerId) : undefined;
    const live = snap ? deriveBillingStatus(snap, now) : null;
    return withProject(row, live, includeFigures);
  });
}
```

Update `getClientAccount` the same way (find the function ~line 134 and thread `includeFigures`):
```ts
export async function getClientAccount(
  id: string
): Promise<ClientAccountWithProject | null> {
  const { role } = await requireAdminOrManager();
  const includeFigures = role === "ADMIN";
  const row = await prisma.clientAccount.findUnique({
    where: { id },
    include: ACCOUNT_INCLUDE,
  });
  if (!row) return null;
  const snapshot = await getAccountSnapshot();
  const snap = row.stripeCustomerId ? snapshot.get(row.stripeCustomerId) : undefined;
  return withProject(
    row,
    snap ? deriveBillingStatus(snap, Date.now()) : null,
    includeFigures
  );
}
```
> If `getClientAccount`'s existing body differs, keep its query shape and only add the `role`/`includeFigures` lines + pass the third arg to `withProject`.

- [ ] **Step 6: Verify types + lint**

Run: `npx tsc --noEmit`
Expected: no errors.
Run: `npm run lint`
Expected: no new errors.

- [ ] **Step 7: Commit**

```bash
git add src/lib/clients/coarse-billing.ts src/lib/clients/__tests__/coarse-billing.test.ts src/actions/clients.ts
git commit -m "feat(billing): role-gate Stripe figures, add coarse billing status

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Clients page — pill for all, figures + deep-link admin-only

Extracts the billing pill UI into a shared module (adds a `NOT_ON_STRIPE` style), threads an `isAdmin` flag through the Clients page, renders the coarse pill for everyone, gates the money block to admins, and adds the "View full billing →" deep link. Stats/filter switch to the coarse status so the "Paying" count is correct for all roles.

**Files:**
- Create: `src/components/analytics/billing/billing-ui.tsx`
- Modify: `src/components/analytics/clients/ClientsTable.tsx`
- Modify: `src/components/analytics/clients/ClientsAdminView.tsx`
- Modify: `src/app/(dashboard)/analytics/clients/page.tsx`

**Interfaces:**
- Consumes: `ClientAccountWithProject` (now with `billingStatusCoarse`), `isPayingCoarse` from Task 1.
- Produces:
  - `billing-ui.tsx` exports `BillingPill({ status }: { status: string })`, `fmtCents(cents)`, `fmtUnix(secs)`, `BILLING_STYLE`.
  - `ClientsAdminView` gains prop `isAdmin: boolean`; `ClientsTable` gains prop `isAdmin: boolean`.

- [ ] **Step 1: Create the shared billing UI module**

```tsx
// src/components/analytics/billing/billing-ui.tsx
import { cn } from "@/lib/utils";

// Billing status → label + chip classes. Covers manual rollup + live Stripe
// statuses + the migration "Not on Stripe" state.
export const BILLING_STYLE: Record<string, { label: string; cls: string }> = {
  ACTIVE: { label: "Paying", cls: "bg-emerald-500/15 text-emerald-400 ring-emerald-500/25" },
  PAID: { label: "Paid", cls: "bg-sky-500/15 text-sky-400 ring-sky-500/25" },
  PENDING: { label: "Pending", cls: "bg-amber-500/15 text-amber-400 ring-amber-500/25" },
  CANCELED: { label: "Canceled", cls: "bg-rose-500/12 text-rose-400 ring-rose-500/20" },
  // Live Stripe-derived variants:
  PAYING: { label: "Paying", cls: "bg-emerald-500/15 text-emerald-400 ring-emerald-500/25" },
  PAST_DUE: { label: "Past due", cls: "bg-rose-500/15 text-rose-400 ring-rose-500/25" },
  LAPSED: { label: "Lapsed", cls: "bg-amber-500/15 text-amber-400 ring-amber-500/25" },
  NOT_ON_STRIPE: { label: "Not on Stripe", cls: "bg-muted/60 text-muted-foreground ring-border/60" },
};

export function BillingPill({ status }: { status: string }) {
  const style = BILLING_STYLE[status];
  if (!style) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide shrink-0 ring-1 ring-inset",
        style.cls
      )}
    >
      {style.label}
    </span>
  );
}

export function fmtCents(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

export function fmtUnix(secs: number | null | undefined): string {
  if (secs == null) return "—";
  return new Date(secs * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
```

- [ ] **Step 2: Point ClientsTable at the shared module + accept `isAdmin`**

In `src/components/analytics/clients/ClientsTable.tsx`:

Delete the local `BILLING_STYLE`, `BillingPill`, `fmtCents`, `fmtUnix` definitions and import them instead:
```ts
import { BillingPill, fmtCents, fmtUnix } from "@/components/analytics/billing/billing-ui";
```
> Keep `ServiceChip` — it references `BILLING_STYLE` directly, so also import `BILLING_STYLE` from the shared module.

Add `isAdmin` to the table's props and thread it to each `Row`:
```ts
export function ClientsTable({
  clients,
  projectOptions,
  onEdit,
  onRefresh,
  onCreateProject,
  isAdmin,
}: {
  clients: ClientAccountWithProject[];
  projectOptions: HubProjectOption[];
  onEdit: (c: ClientAccountWithProject) => void;
  onRefresh: () => void;
  onCreateProject: (c: ClientAccountWithProject) => void;
  isAdmin: boolean;
}) {
  /* ...pass isAdmin into every <Row .../> render... */
}
```
Add `isAdmin: boolean` to the `Row` component's props signature and the map that renders rows (`<Row key={...} isAdmin={isAdmin} .../>`).

- [ ] **Step 3: Billing table cell — coarse pill for all, link for admins**

Replace the Billing `<td>` (currently ~line 252) with:
```tsx
{/* Billing — coarse pill for everyone; admins deep-link to full billing. */}
<td className="px-3 py-2.5 align-middle hidden md:table-cell">
  {c.billingStatusCoarse ? (
    isAdmin ? (
      <a
        href={`/analytics/billing?client=${c.id}`}
        onClick={stop}
        title="Open full billing"
        className="inline-flex hover:opacity-80 transition-opacity"
      >
        <BillingPill status={c.billingStatusCoarse} />
      </a>
    ) : (
      <BillingPill status={c.billingStatusCoarse} />
    )
  ) : (
    <span className="text-[12px] text-muted-foreground/40">—</span>
  )}
</td>
```

- [ ] **Step 4: Gate the money block + add "View full billing" link**

Wrap the entire "Billing (Stripe)" expanded block (the `<div>` starting ~line 380) so it only renders for admins, and append the deep link. Replace from `{/* Billing (Stripe) */}` through the end of that `<div>` with:
```tsx
{/* Billing (Stripe) — admin only (money figures) */}
{isAdmin && c.liveBilling && (
  <div>
    <SectionLabel>Billing (Stripe)</SectionLabel>
    <div className="flex flex-col gap-2 text-[12.5px]">
      <div className="flex items-center gap-2">
        <BillingPill status={c.liveBilling.status} />
        {c.stripeCustomerId && (
          <a
            href={`https://dashboard.stripe.com/customers/${c.stripeCustomerId}`}
            target="_blank"
            rel="noreferrer"
            onClick={stop}
            className="text-[11.5px] text-primary hover:underline"
          >
            Stripe ↗
          </a>
        )}
      </div>
      <DetailRow label="MRR" value={c.liveBilling.mrrCents != null ? `${fmtCents(c.liveBilling.mrrCents)}/mo` : "—"} />
      <DetailRow label="Last payment" value={c.liveBilling.lastPaymentAt ? `${fmtCents(c.liveBilling.lastPaymentCents)} · ${fmtUnix(c.liveBilling.lastPaymentAt)}` : "—"} />
      <DetailRow label="Next invoice" value={c.liveBilling.nextInvoiceAt ? fmtUnix(c.liveBilling.nextInvoiceAt) : "—"} />
      <DetailRow label="Past due" value={c.liveBilling.pastDueCents > 0 ? fmtCents(c.liveBilling.pastDueCents) : "—"} />
    </div>
    <a
      href={`/analytics/billing?client=${c.id}`}
      onClick={stop}
      className="mt-2 inline-flex items-center gap-1 text-[12px] text-primary hover:underline"
    >
      View full billing →
    </a>
  </div>
)}
```
> This reuses the existing detail-row rendering. If the original block used an inline array/`.map` instead of a `DetailRow` component, keep whatever row primitive already exists in the file — only the `{isAdmin && c.liveBilling && (...)}` gate and the trailing "View full billing →" anchor are new. Do not invent `DetailRow` if the file names it differently; match the file.

- [ ] **Step 5: Switch stats + filter to coarse status in ClientsAdminView**

In `src/components/analytics/clients/ClientsAdminView.tsx`:

Add import + prop:
```ts
import { isPayingCoarse } from "@/lib/clients/coarse-billing";
```
```ts
export function ClientsAdminView({
  clients: initialClients,
  projectOptions,
  isAdmin,
}: {
  clients: ClientAccountWithProject[];
  projectOptions: HubProjectOption[];
  isAdmin: boolean;
}) {
```

In the `stats` memo, change the paying count:
```ts
if (isPayingCoarse(c.billingStatusCoarse)) paying++;
```

In the `filtered` memo, change the paying filter:
```ts
if (paying === "yes" && !isPayingCoarse(c.billingStatusCoarse)) return false;
```

Pass `isAdmin` into the table render:
```tsx
<ClientsTable
  clients={filtered}
  projectOptions={projectOptions}
  onEdit={onEdit}
  onRefresh={refresh}
  onCreateProject={(c) => setCreateProjectFor({ id: c.id, businessName: c.businessName })}
  isAdmin={isAdmin}
/>
```

- [ ] **Step 6: Pass `isAdmin` from the page**

In `src/app/(dashboard)/analytics/clients/page.tsx`, change the render line:
```tsx
return (
  <ClientsAdminView
    clients={clients}
    projectOptions={projectOptions}
    isAdmin={user?.role === "ADMIN"}
  />
);
```

- [ ] **Step 7: Verify types + lint**

Run: `npx tsc --noEmit` → no errors.
Run: `npm run lint` → no new errors.

- [ ] **Step 8: Manual check (ask the user)**

Ask the user to open `/analytics/clients` and confirm: as ADMIN the pill links and the expanded "Billing (Stripe)" figures + "View full billing →" show; as MANAGER/MEMBER the pill still shows (Paying/Past due/etc.) but no money figures and no link. Verify light + dark.

- [ ] **Step 9: Commit**

```bash
git add src/components/analytics/billing/billing-ui.tsx src/components/analytics/clients/ClientsTable.tsx src/components/analytics/clients/ClientsAdminView.tsx "src/app/(dashboard)/analytics/clients/page.tsx"
git commit -m "feat(billing): coarse pill for all roles, gate figures + deep-link to admins

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 3: Portfolio aggregation + `getBillingPortfolio`

Pure aggregation of per-client `LiveBillingDetail`s into portfolio KPIs, plus the admin action that feeds the dashboard top row.

**Files:**
- Create: `src/lib/stripe/portfolio.ts`
- Create: `src/lib/stripe/__tests__/portfolio.test.ts`
- Modify: `src/actions/stripe.ts`

**Interfaces:**
- Consumes: `LiveBillingDetail` from `@/lib/stripe/types`, `getAccountSnapshot`, `deriveBillingStatus`.
- Produces:
  - `type BillingPortfolio = { totalMrrCents: number; arrCents: number; activeSubscriptions: number; pastDueCents: number; delinquentCount: number; linkedClientCount: number }`
  - `aggregatePortfolio(details: LiveBillingDetail[]): BillingPortfolio`
  - action `getBillingPortfolio(): Promise<BillingPortfolio>` (ADMIN only)

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/stripe/__tests__/portfolio.test.ts
import { aggregatePortfolio } from "../portfolio";
import type { LiveBillingDetail } from "../types";

const d = (p: Partial<LiveBillingDetail>): LiveBillingDetail => ({
  status: "PAYING",
  mrrCents: null,
  lastPaymentCents: null,
  lastPaymentAt: null,
  nextInvoiceAt: null,
  pastDueCents: 0,
  ...p,
});

test("sums MRR, ARR, active subs, past-due, delinquent", () => {
  const out = aggregatePortfolio([
    d({ status: "PAYING", mrrCents: 100000 }),
    d({ status: "PAYING", mrrCents: 50000 }),
    d({ status: "PAST_DUE", mrrCents: 20000, pastDueCents: 7500 }),
    d({ status: "LAPSED", mrrCents: null }),
  ]);
  expect(out.totalMrrCents).toBe(170000);
  expect(out.arrCents).toBe(170000 * 12);
  expect(out.activeSubscriptions).toBe(3); // rows with a non-null MRR
  expect(out.pastDueCents).toBe(7500);
  expect(out.delinquentCount).toBe(1); // PAST_DUE rows
  expect(out.linkedClientCount).toBe(4);
});

test("empty input yields zeros", () => {
  const out = aggregatePortfolio([]);
  expect(out).toEqual({
    totalMrrCents: 0,
    arrCents: 0,
    activeSubscriptions: 0,
    pastDueCents: 0,
    delinquentCount: 0,
    linkedClientCount: 0,
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- portfolio`
Expected: FAIL — cannot find module `../portfolio`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/stripe/portfolio.ts
import type { LiveBillingDetail } from "./types";

export type BillingPortfolio = {
  totalMrrCents: number;
  arrCents: number;
  activeSubscriptions: number;
  pastDueCents: number;
  delinquentCount: number;
  linkedClientCount: number;
};

/** Pure: fold per-client live billing into portfolio KPIs. */
export function aggregatePortfolio(details: LiveBillingDetail[]): BillingPortfolio {
  let totalMrrCents = 0;
  let activeSubscriptions = 0;
  let pastDueCents = 0;
  let delinquentCount = 0;
  for (const d of details) {
    if (d.mrrCents != null) {
      totalMrrCents += d.mrrCents;
      activeSubscriptions += 1;
    }
    pastDueCents += d.pastDueCents;
    if (d.status === "PAST_DUE") delinquentCount += 1;
  }
  return {
    totalMrrCents,
    arrCents: totalMrrCents * 12,
    activeSubscriptions,
    pastDueCents,
    delinquentCount,
    linkedClientCount: details.length,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- portfolio`
Expected: PASS (2 tests).

- [ ] **Step 5: Add the admin action**

Append to `src/actions/stripe.ts`:
```ts
import { requireAdmin } from "@/lib/agents/auth";
import { getAccountSnapshot } from "@/lib/stripe/snapshot";
import { deriveBillingStatus } from "@/lib/stripe/derive";
import { aggregatePortfolio, type BillingPortfolio } from "@/lib/stripe/portfolio";
// (add these to the existing import block; `requireAdminOrManager` import already exists)
```
```ts
/** Portfolio billing KPIs across all Stripe-linked clients. ADMIN only. */
export async function getBillingPortfolio(): Promise<BillingPortfolio> {
  await requireAdmin();
  const snapshot = await getAccountSnapshot();
  const now = Date.now();
  const details = [...snapshot.values()].map((snap) => deriveBillingStatus(snap, now));
  return aggregatePortfolio(details);
}
```

- [ ] **Step 6: Verify types + lint**

Run: `npx tsc --noEmit` → no errors.
Run: `npm run lint` → no new errors.

- [ ] **Step 7: Commit**

```bash
git add src/lib/stripe/portfolio.ts src/lib/stripe/__tests__/portfolio.test.ts src/actions/stripe.ts
git commit -m "feat(billing): portfolio KPI aggregation + getBillingPortfolio action

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 4: Per-client billing detail

A pure mapper from raw Stripe subscriptions/invoices to a drill-down view type, plus the admin action that fetches one customer on demand (hosted invoice URLs, full history).

**Files:**
- Create: `src/lib/stripe/detail.ts`
- Create: `src/lib/stripe/__tests__/detail.test.ts`
- Modify: `src/lib/stripe/derive.ts` (export `monthlyEquivalentCents`)
- Modify: `src/actions/stripe.ts`

**Interfaces:**
- Consumes: `Stripe` types; `monthlyEquivalentCents` (newly exported from `derive.ts`); `StripeInterval` from `types.ts`.
- Produces:
  - `type SubscriptionLine`, `type InvoiceLine`, `type ClientBillingDetail`
  - `mapClientBillingDetail(subs, invoices, delinquent): ClientBillingDetail`
  - action `getClientBillingDetail(clientAccountId: string): Promise<{ account: {...}; detail: ClientBillingDetail | null }>` (ADMIN only)

- [ ] **Step 1: Export the MRR helper from derive.ts**

In `src/lib/stripe/derive.ts` change `function monthlyEquivalentCents` to `export function monthlyEquivalentCents`. No other change.

- [ ] **Step 2: Write the failing test**

```ts
// src/lib/stripe/__tests__/detail.test.ts
import { mapClientBillingDetail } from "../detail";
import type Stripe from "stripe";

test("maps subscriptions and invoices to view lines", () => {
  const subs = [
    {
      status: "active",
      items: { data: [{ price: { unit_amount: 200000, recurring: { interval: "month", interval_count: 1 } }, quantity: 1, current_period_end: 1_800_000_000 }] },
    },
  ] as unknown as Stripe.Subscription[];
  const invoices = [
    { id: "in_1", number: "A-1", status: "paid", amount_due: 200000, amount_paid: 200000, created: 1_700_000_000, hosted_invoice_url: "https://pay/1" },
    { id: "in_2", number: null, status: "open", amount_due: 50000, amount_paid: 0, created: 1_700_100_000, hosted_invoice_url: null },
  ] as unknown as Stripe.Invoice[];

  const out = mapClientBillingDetail(subs, invoices, true);

  expect(out.delinquent).toBe(true);
  expect(out.subscriptions[0].mrrCents).toBe(200000);
  expect(out.subscriptions[0].currentPeriodEnd).toBe(1_800_000_000);
  expect(out.invoices).toHaveLength(2);
  expect(out.invoices[0]).toMatchObject({
    id: "in_1",
    number: "A-1",
    status: "paid",
    amountDueCents: 200000,
    hostedInvoiceUrl: "https://pay/1",
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test -- detail`
Expected: FAIL — cannot find module `../detail`.

- [ ] **Step 4: Write minimal implementation**

```ts
// src/lib/stripe/detail.ts
import type Stripe from "stripe";
import type { StripeInterval } from "./types";
import { monthlyEquivalentCents } from "./derive";

export type SubscriptionLine = {
  status: string;
  mrrCents: number;
  interval: StripeInterval;
  intervalCount: number;
  currentPeriodEnd: number | null;
};

export type InvoiceLine = {
  id: string;
  number: string | null;
  status: string;
  amountDueCents: number;
  amountPaidCents: number;
  created: number;
  hostedInvoiceUrl: string | null;
};

export type ClientBillingDetail = {
  delinquent: boolean;
  subscriptions: SubscriptionLine[];
  invoices: InvoiceLine[];
};

/** Pure: raw Stripe sub/invoice lists → drill-down view. */
export function mapClientBillingDetail(
  subs: Stripe.Subscription[],
  invoices: Stripe.Invoice[],
  delinquent: boolean
): ClientBillingDetail {
  const subscriptions: SubscriptionLine[] = subs.map((sub) => {
    let intervalCents = 0;
    let interval: StripeInterval = "month";
    let intervalCount = 1;
    let periodEnd: number | null = null;
    for (const item of sub.items?.data ?? []) {
      const price = item.price;
      const qty = item.quantity ?? 1;
      intervalCents += (price?.unit_amount ?? 0) * qty;
      if (price?.recurring) {
        interval = price.recurring.interval as StripeInterval;
        intervalCount = price.recurring.interval_count ?? 1;
      }
      const cpe = (item as unknown as { current_period_end?: number }).current_period_end;
      if (cpe != null) periodEnd = cpe;
    }
    return {
      status: sub.status,
      mrrCents: monthlyEquivalentCents({ status: sub.status, intervalCents, interval, intervalCount, currentPeriodEnd: periodEnd }),
      interval,
      intervalCount,
      currentPeriodEnd:
        periodEnd ??
        (sub as unknown as { current_period_end?: number | null }).current_period_end ??
        null,
    };
  });

  const invoiceLines: InvoiceLine[] = invoices
    .map((inv) => ({
      id: inv.id ?? "",
      number: inv.number ?? null,
      status: inv.status ?? "draft",
      amountDueCents: inv.amount_due ?? 0,
      amountPaidCents: inv.amount_paid ?? 0,
      created: inv.created,
      hostedInvoiceUrl:
        (inv as unknown as { hosted_invoice_url?: string | null }).hosted_invoice_url ?? null,
    }))
    .sort((a, b) => b.created - a.created);

  return { delinquent, subscriptions, invoices: invoiceLines };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test -- detail`
Expected: PASS.

- [ ] **Step 6: Add the admin action**

Append to `src/actions/stripe.ts`:
```ts
import { getStripe } from "@/lib/stripe/client";
import { mapClientBillingDetail, type ClientBillingDetail } from "@/lib/stripe/detail";
// (fold into the existing import block)

export type ClientBillingView = {
  account: {
    id: string;
    businessName: string;
    contactEmail: string | null;
    stripeCustomerId: string | null;
  };
  detail: ClientBillingDetail | null;
};

/** Full billing detail for one client (on-demand per-customer fetch). ADMIN only. */
export async function getClientBillingDetail(
  clientAccountId: string
): Promise<ClientBillingView | null> {
  await requireAdmin();
  const account = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { id: true, businessName: true, contactEmail: true, stripeCustomerId: true },
  });
  if (!account) return null;

  const stripe = getStripe();
  if (!stripe || !account.stripeCustomerId) {
    return { account, detail: null };
  }

  const customerId = account.stripeCustomerId;
  const [subs, invoices, customer] = await Promise.all([
    stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 }),
    stripe.invoices.list({ customer: customerId, limit: 100 }),
    stripe.customers.retrieve(customerId),
  ]);
  const delinquent =
    !("deleted" in customer && customer.deleted) && !!(customer as { delinquent?: boolean }).delinquent;

  return {
    account,
    detail: mapClientBillingDetail(subs.data, invoices.data, delinquent),
  };
}
```

- [ ] **Step 7: Verify types + lint**

Run: `npx tsc --noEmit` → no errors.
Run: `npm run lint` → no new errors.

- [ ] **Step 8: Commit**

```bash
git add src/lib/stripe/detail.ts src/lib/stripe/__tests__/detail.test.ts src/lib/stripe/derive.ts src/actions/stripe.ts
git commit -m "feat(billing): per-client billing detail mapper + getClientBillingDetail

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 5: Send-invoice write path

The single Stripe write: validate inputs, resolve-or-create the customer (migration on-ramp), create invoice items, finalize + send. Pure validator and a mockable send helper are unit-tested; the action wires prisma + auth + cache-bust.

**Files:**
- Create: `src/lib/stripe/invoice.ts`
- Create: `src/lib/stripe/__tests__/invoice.test.ts`
- Modify: `src/actions/stripe.ts`

**Interfaces:**
- Consumes: `Stripe`, `getStripe`, `getAccountSnapshot`, `requireAdmin`, prisma.
- Produces:
  - `type InvoiceLineInput = { description: string; amountCents: number }`
  - `type SendInvoiceOpts = { daysUntilDue?: number; memo?: string }`
  - `validateInvoiceInput(lineItems, daysUntilDue): string | null`
  - `sendStripeInvoice({ stripe, customerId, lineItems, daysUntilDue, memo, idempotencyKey }): Promise<{ invoiceId: string; hostedInvoiceUrl: string | null }>`
  - `type SendInvoiceResult = { invoiceId: string; hostedInvoiceUrl: string | null; stripeCustomerId: string; createdCustomer: boolean }`
  - action `sendClientInvoice(clientAccountId, lineItems, opts?): Promise<SendInvoiceResult>` (ADMIN only)

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/stripe/__tests__/invoice.test.ts
import { validateInvoiceInput, sendStripeInvoice } from "../invoice";

test("validate rejects empty line items", () => {
  expect(validateInvoiceInput([], 7)).toMatch(/at least one/i);
});

test("validate rejects non-positive amount", () => {
  expect(validateInvoiceInput([{ description: "x", amountCents: 0 }], 7)).toMatch(/amount/i);
});

test("validate rejects blank description", () => {
  expect(validateInvoiceInput([{ description: "  ", amountCents: 100 }], 7)).toMatch(/description/i);
});

test("validate rejects bad due window", () => {
  expect(validateInvoiceInput([{ description: "x", amountCents: 100 }], 0)).toMatch(/due/i);
});

test("validate passes a good payload", () => {
  expect(validateInvoiceInput([{ description: "SEO — July", amountCents: 150000 }], 7)).toBeNull();
});

test("sendStripeInvoice creates items, invoice, finalizes and sends", async () => {
  const calls: string[] = [];
  const stripe = {
    invoiceItems: { create: jest.fn(async () => { calls.push("item"); return {}; }) },
    invoices: {
      create: jest.fn(async () => { calls.push("create"); return { id: "in_1" }; }),
      finalizeInvoice: jest.fn(async () => { calls.push("finalize"); return { id: "in_1", hosted_invoice_url: "https://pay/1" }; }),
      sendInvoice: jest.fn(async () => { calls.push("send"); return { id: "in_1", hosted_invoice_url: "https://pay/1" }; }),
    },
  } as never;

  const out = await sendStripeInvoice({
    stripe,
    customerId: "cus_1",
    lineItems: [{ description: "SEO", amountCents: 150000 }],
    daysUntilDue: 7,
    memo: "Thanks",
    idempotencyKey: "key-1",
  });

  expect(out).toEqual({ invoiceId: "in_1", hostedInvoiceUrl: "https://pay/1" });
  expect(calls).toEqual(["item", "create", "finalize", "send"]);
  // invoice created as send_invoice with the due window + idempotency key
  const createArg = (stripe as never as { invoices: { create: jest.Mock } }).invoices.create.mock.calls[0];
  expect(createArg[0]).toMatchObject({ customer: "cus_1", collection_method: "send_invoice", days_until_due: 7 });
  expect(createArg[1]).toMatchObject({ idempotencyKey: "key-1" });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- invoice`
Expected: FAIL — cannot find module `../invoice`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/stripe/invoice.ts
import type Stripe from "stripe";

export type InvoiceLineInput = { description: string; amountCents: number };
export type SendInvoiceOpts = { daysUntilDue?: number; memo?: string };

/** Pure input validation. Returns an error message, or null when valid. */
export function validateInvoiceInput(
  lineItems: InvoiceLineInput[],
  daysUntilDue: number
): string | null {
  if (!lineItems.length) return "Add at least one line item.";
  for (const li of lineItems) {
    if (!li.description.trim()) return "Every line item needs a description.";
    if (!Number.isFinite(li.amountCents) || li.amountCents <= 0)
      return "Every line item needs a positive amount.";
  }
  if (!Number.isInteger(daysUntilDue) || daysUntilDue < 1)
    return "Due window must be at least 1 day.";
  return null;
}

/** The one Stripe write: items → invoice(send_invoice) → finalize → send. */
export async function sendStripeInvoice(params: {
  stripe: Stripe;
  customerId: string;
  lineItems: InvoiceLineInput[];
  daysUntilDue: number;
  memo?: string;
  idempotencyKey: string;
}): Promise<{ invoiceId: string; hostedInvoiceUrl: string | null }> {
  const { stripe, customerId, lineItems, daysUntilDue, memo, idempotencyKey } = params;

  for (const li of lineItems) {
    await stripe.invoiceItems.create({
      customer: customerId,
      amount: li.amountCents,
      currency: "usd",
      description: li.description.trim(),
    });
  }

  const invoice = await stripe.invoices.create(
    {
      customer: customerId,
      collection_method: "send_invoice",
      days_until_due: daysUntilDue,
      description: memo?.trim() || undefined,
      auto_advance: false,
    },
    { idempotencyKey }
  );

  const invoiceId = invoice.id!;
  await stripe.invoices.finalizeInvoice(invoiceId);
  const sent = await stripe.invoices.sendInvoice(invoiceId);

  return {
    invoiceId,
    hostedInvoiceUrl:
      (sent as unknown as { hosted_invoice_url?: string | null }).hosted_invoice_url ?? null,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- invoice`
Expected: PASS (6 tests).

- [ ] **Step 5: Add the admin action**

Append to `src/actions/stripe.ts` (imports fold into the existing block):
```ts
import { createHash } from "crypto";
import {
  validateInvoiceInput,
  sendStripeInvoice,
  type InvoiceLineInput,
  type SendInvoiceOpts,
} from "@/lib/stripe/invoice";

export type SendInvoiceResult = {
  invoiceId: string;
  hostedInvoiceUrl: string | null;
  stripeCustomerId: string;
  createdCustomer: boolean;
};

/** Send a one-off invoice to a client. Creates + links the Stripe customer on
 *  first send (migration on-ramp). ADMIN only. */
export async function sendClientInvoice(
  clientAccountId: string,
  lineItems: InvoiceLineInput[],
  opts: SendInvoiceOpts = {}
): Promise<SendInvoiceResult> {
  await requireAdmin();

  const daysUntilDue = opts.daysUntilDue ?? 7;
  const invalid = validateInvoiceInput(lineItems, daysUntilDue);
  if (invalid) throw new Error(invalid);

  const stripe = getStripe();
  if (!stripe) throw new Error("Stripe is not configured.");

  const account = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { id: true, businessName: true, contactEmail: true, stripeCustomerId: true },
  });
  if (!account) throw new Error("Client not found.");

  // Resolve or create the Stripe customer, persisting the link on create.
  let customerId = account.stripeCustomerId;
  let createdCustomer = false;
  if (!customerId) {
    const customer = await stripe.customers.create({
      name: account.businessName,
      email: account.contactEmail ?? undefined,
      metadata: { clientAccountId: account.id },
    });
    customerId = customer.id;
    createdCustomer = true;
    await prisma.clientAccount.update({
      where: { id: account.id },
      data: { stripeCustomerId: customerId },
    });
  }

  // Deterministic key over content + a 30s bucket blocks accidental double-sends.
  const bucket = Math.floor(Date.now() / 30_000);
  const idempotencyKey = createHash("sha256")
    .update(`${account.id}:${bucket}:${JSON.stringify(lineItems)}:${daysUntilDue}`)
    .digest("hex")
    .slice(0, 40);

  const { invoiceId, hostedInvoiceUrl } = await sendStripeInvoice({
    stripe,
    customerId,
    lineItems,
    daysUntilDue,
    memo: opts.memo,
    idempotencyKey,
  });

  // New invoice must show immediately in the drill-down + clients list.
  await getAccountSnapshot(true);
  revalidatePath("/analytics/billing");
  revalidatePath("/analytics/clients");

  return { invoiceId, hostedInvoiceUrl, stripeCustomerId: customerId, createdCustomer };
}
```
> `revalidatePath` and `prisma` are already imported at the top of `stripe.ts`; only add the new imports that don't exist yet.

- [ ] **Step 6: Verify types + lint**

Run: `npx tsc --noEmit` → no errors.
Run: `npm run lint` → no new errors.

- [ ] **Step 7: Commit**

```bash
git add src/lib/stripe/invoice.ts src/lib/stripe/__tests__/invoice.test.ts src/actions/stripe.ts
git commit -m "feat(billing): send-invoice write path with customer create-on-first-send

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 6: Billing page shell — portfolio KPIs + clients table

The admin-only `/analytics/billing` route: guard, portfolio KPI tiles, and a per-client billing table. Drill-down + send-invoice come in Tasks 7–8.

**Files:**
- Create: `src/app/(dashboard)/analytics/billing/page.tsx`
- Create: `src/app/(dashboard)/analytics/billing/loading.tsx`
- Create: `src/components/analytics/billing/BillingKpis.tsx`
- Create: `src/components/analytics/billing/BillingClientsTable.tsx`

**Interfaces:**
- Consumes: `getBillingPortfolio` (Task 3), `listClientAccounts` (Task 1, admin call includes figures), `BillingPill`/`fmtCents`/`fmtUnix` (Task 2), `isPayingCoarse` (Task 1).
- Produces: page renders KPIs + table; table rows link to `?client=<id>` (drill-down wired in Task 7).

- [ ] **Step 1: Portfolio KPI tiles component**

```tsx
// src/components/analytics/billing/BillingKpis.tsx
import { DollarSign, TrendingUp, CreditCard, AlertTriangle, Users } from "lucide-react";
import { fmtCents } from "./billing-ui";
import type { BillingPortfolio } from "@/lib/stripe/portfolio";

export function BillingKpis({ p }: { p: BillingPortfolio }) {
  const tiles = [
    { icon: DollarSign, label: "MRR", value: `${fmtCents(p.totalMrrCents)}/mo`, accent: "text-emerald-400" },
    { icon: TrendingUp, label: "ARR", value: fmtCents(p.arrCents), accent: "text-sky-400" },
    { icon: CreditCard, label: "Active subs", value: String(p.activeSubscriptions), accent: "text-primary" },
    { icon: AlertTriangle, label: "Past due", value: fmtCents(p.pastDueCents), accent: "text-rose-400" },
    { icon: Users, label: "Delinquent", value: String(p.delinquentCount), accent: "text-amber-400" },
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      {tiles.map((t) => (
        <div
          key={t.label}
          className="relative overflow-hidden rounded-2xl border border-border/60 bg-gradient-to-br from-card/70 to-card/20 px-4 py-4"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted/40 ring-1 ring-inset ring-border/50">
              <t.icon className={`h-[18px] w-[18px] ${t.accent}`} />
            </div>
            <div className="min-w-0">
              <div className="text-[22px] font-semibold tabular-nums leading-none tracking-tight truncate">
                {t.value}
              </div>
              <div className="mt-1.5 text-[10px] uppercase tracking-wide text-muted-foreground truncate">
                {t.label}
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
```

- [ ] **Step 2: Per-client billing table component**

```tsx
// src/components/analytics/billing/BillingClientsTable.tsx
import Link from "next/link";
import { BillingPill, fmtCents, fmtUnix } from "./billing-ui";
import type { ClientAccountWithProject } from "@/actions/clients";

export function BillingClientsTable({ clients }: { clients: ClientAccountWithProject[] }) {
  // Highest MRR first, then biggest past-due — the accounts worth attention.
  const rows = [...clients].sort((a, b) => {
    const am = a.liveBilling?.mrrCents ?? 0;
    const bm = b.liveBilling?.mrrCents ?? 0;
    if (bm !== am) return bm - am;
    return (b.liveBilling?.pastDueCents ?? 0) - (a.liveBilling?.pastDueCents ?? 0);
  });

  return (
    <div className="rounded-2xl border border-border/60 overflow-hidden">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="px-4 py-2.5 font-medium">Client</th>
            <th className="px-3 py-2.5 font-medium">Status</th>
            <th className="px-3 py-2.5 font-medium text-right">MRR</th>
            <th className="px-3 py-2.5 font-medium text-right">Past due</th>
            <th className="px-3 py-2.5 font-medium hidden sm:table-cell">Next invoice</th>
            <th className="px-3 py-2.5 font-medium hidden md:table-cell">Last payment</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} className="border-t border-border/40 hover:bg-foreground/[0.03] transition-colors">
              <td className="px-4 py-2.5">
                <Link href={`/analytics/billing?client=${c.id}`} className="font-medium hover:text-primary transition-colors">
                  {c.businessName}
                </Link>
              </td>
              <td className="px-3 py-2.5">
                {c.stripeCustomerId
                  ? <BillingPill status={c.liveBilling?.status ?? "LAPSED"} />
                  : <BillingPill status="NOT_ON_STRIPE" />}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">
                {c.liveBilling?.mrrCents != null ? `${fmtCents(c.liveBilling.mrrCents)}/mo` : "—"}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">
                {c.liveBilling && c.liveBilling.pastDueCents > 0
                  ? <span className="text-rose-400">{fmtCents(c.liveBilling.pastDueCents)}</span>
                  : "—"}
              </td>
              <td className="px-3 py-2.5 hidden sm:table-cell tabular-nums">
                {fmtUnix(c.liveBilling?.nextInvoiceAt)}
              </td>
              <td className="px-3 py-2.5 hidden md:table-cell tabular-nums">
                {c.liveBilling?.lastPaymentAt ? fmtUnix(c.liveBilling.lastPaymentAt) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

- [ ] **Step 3: Loading skeleton**

```tsx
// src/app/(dashboard)/analytics/billing/loading.tsx
export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 py-8">
      <div className="h-8 w-40 rounded-lg bg-muted/40 animate-pulse" />
      <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-[84px] rounded-2xl bg-muted/30 animate-pulse" />
        ))}
      </div>
      <div className="mt-6 h-64 rounded-2xl bg-muted/20 animate-pulse" />
    </div>
  );
}
```

- [ ] **Step 4: Page shell (guard + KPIs + table)**

```tsx
// src/app/(dashboard)/analytics/billing/page.tsx
import { requireAdmin } from "@/lib/agents/auth";
import { isStripeConfigured } from "@/lib/stripe/client";
import { getBillingPortfolio } from "@/actions/stripe";
import { listClientAccounts } from "@/actions/clients";
import { BillingKpis } from "@/components/analytics/billing/BillingKpis";
import { BillingClientsTable } from "@/components/analytics/billing/BillingClientsTable";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  await requireAdmin();

  if (!isStripeConfigured()) {
    return (
      <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 py-8">
        <h1 className="text-[26px] font-bold tracking-tight">Billing</h1>
        <p className="mt-4 text-[13px] text-muted-foreground">
          Stripe is not configured. Set <code>STRIPE_SECRET_KEY</code> to enable live billing.
        </p>
      </div>
    );
  }

  const [portfolio, clients] = await Promise.all([
    getBillingPortfolio(),
    listClientAccounts(),
  ]);

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 py-8">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight leading-none">Billing</h1>
          <p className="mt-1.5 text-[13px] text-muted-foreground">
            Company financials — revenue, past-due, and per-client billing.
          </p>
        </div>
      </div>

      <div className="mt-6">
        <BillingKpis p={portfolio} />
      </div>

      <div className="mt-8">
        <h2 className="text-[15px] font-semibold tracking-tight mb-3">Clients</h2>
        <BillingClientsTable clients={clients} />
      </div>
    </div>
  );
}
```

- [ ] **Step 5: Verify types + lint**

Run: `npx tsc --noEmit` → no errors.
Run: `npm run lint` → no new errors.

- [ ] **Step 6: Manual check (ask the user)**

Ask the user to open `/analytics/billing` as ADMIN — confirm KPI tiles + sorted client table render — and as MANAGER — confirm the route redirects/forbids. Verify light + dark.

- [ ] **Step 7: Commit**

```bash
git add "src/app/(dashboard)/analytics/billing/page.tsx" "src/app/(dashboard)/analytics/billing/loading.tsx" src/components/analytics/billing/BillingKpis.tsx src/components/analytics/billing/BillingClientsTable.tsx
git commit -m "feat(billing): admin billing dashboard shell — KPIs + clients table

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 7: Per-client drill-down (deep-link target)

Renders full billing detail for one client when `?client=<id>` is present — subscriptions, full invoice history with hosted links, delinquency, and "Open in Stripe" escape hatches.

**Files:**
- Create: `src/components/analytics/billing/ClientBillingDetail.tsx`
- Modify: `src/app/(dashboard)/analytics/billing/page.tsx`

**Interfaces:**
- Consumes: `getClientBillingDetail` + `ClientBillingView` (Task 4), `BillingPill`/`fmtCents`/`fmtUnix`.
- Produces: `ClientBillingDetailPanel({ view }: { view: ClientBillingView })` client component (hosts the Send-invoice button slot filled in Task 8).

- [ ] **Step 1: Drill-down component**

```tsx
// src/components/analytics/billing/ClientBillingDetail.tsx
"use client";

import Link from "next/link";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { BillingPill, fmtCents, fmtUnix } from "./billing-ui";
import type { ClientBillingView } from "@/actions/stripe";

export function ClientBillingDetailPanel({ view }: { view: ClientBillingView }) {
  const { account, detail } = view;
  const stripeCustomerUrl = account.stripeCustomerId
    ? `https://dashboard.stripe.com/customers/${account.stripeCustomerId}`
    : null;

  return (
    <div className="rounded-2xl border border-border/60 bg-card/40 p-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <Link href="/analytics/billing" className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-primary transition-colors">
            <ArrowLeft className="h-3.5 w-3.5" /> All clients
          </Link>
          <h2 className="mt-2 text-[18px] font-semibold tracking-tight">{account.businessName}</h2>
          <p className="text-[12.5px] text-muted-foreground">{account.contactEmail ?? "No contact email"}</p>
        </div>
        <div className="flex items-center gap-2">
          {stripeCustomerUrl && (
            <a href={stripeCustomerUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-border/60 px-2.5 py-1.5 text-[12px] hover:bg-muted/40 transition-colors">
              Open in Stripe <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          {/* Send-invoice trigger is mounted here in Task 8. */}
        </div>
      </div>

      {!account.stripeCustomerId ? (
        <p className="mt-5 text-[13px] text-muted-foreground">
          Not on Stripe yet. Send an invoice to create the customer and start billing.
        </p>
      ) : !detail ? (
        <p className="mt-5 text-[13px] text-muted-foreground">No billing data available.</p>
      ) : (
        <div className="mt-5 grid gap-6 lg:grid-cols-2">
          {/* Subscriptions */}
          <div>
            <h3 className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">Subscriptions</h3>
            {detail.subscriptions.length === 0 ? (
              <p className="text-[12.5px] text-muted-foreground/60">None</p>
            ) : (
              <div className="flex flex-col gap-2">
                {detail.subscriptions.map((s, i) => (
                  <div key={i} className="flex items-center justify-between rounded-lg border border-border/60 bg-card/50 px-3 py-2 text-[12.5px]">
                    <span className="capitalize">{s.status}</span>
                    <span className="tabular-nums">
                      {fmtCents(s.mrrCents)}/mo · next {fmtUnix(s.currentPeriodEnd)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Invoices */}
          <div>
            <h3 className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">Invoices</h3>
            {detail.invoices.length === 0 ? (
              <p className="text-[12.5px] text-muted-foreground/60">None</p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {detail.invoices.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-card/50 px-3 py-2 text-[12.5px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <BillingPill status={inv.status === "paid" ? "PAID" : inv.status === "open" ? "PENDING" : "CANCELED"} />
                      <span className="text-muted-foreground truncate">{inv.number ?? inv.id}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span>{fmtCents(inv.amountDueCents)}</span>
                      <span className="text-muted-foreground/60">{fmtUnix(inv.created)}</span>
                      {inv.hostedInvoiceUrl && (
                        <a href={inv.hostedInvoiceUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                          View
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Wire the drill-down into the page via `?client=`**

In `src/app/(dashboard)/analytics/billing/page.tsx`, accept `searchParams` and render the panel when `client` is set. Update the signature and add the branch above the KPIs:
```tsx
import { getClientBillingDetail } from "@/actions/stripe";
import { ClientBillingDetailPanel } from "@/components/analytics/billing/ClientBillingDetail";

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ client?: string }>;
}) {
  await requireAdmin();
  const { client } = await searchParams;

  if (!isStripeConfigured()) {
    /* ...unchanged not-configured branch... */
  }

  // Drill-down view when a client is selected.
  if (client) {
    const view = await getClientBillingDetail(client);
    if (view) {
      return (
        <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 py-8">
          <ClientBillingDetailPanel view={view} />
        </div>
      );
    }
  }

  const [portfolio, clients] = await Promise.all([
    getBillingPortfolio(),
    listClientAccounts(),
  ]);
  /* ...unchanged KPIs + table return... */
}
```
> Next 16 passes `searchParams` as a Promise — keep the `await searchParams`.

- [ ] **Step 3: Verify types + lint**

Run: `npx tsc --noEmit` → no errors.
Run: `npm run lint` → no new errors.

- [ ] **Step 4: Manual check (ask the user)**

Ask the user to click a client on `/analytics/billing` (and follow "View full billing →" from the Clients page) → confirm the drill-down shows subscriptions + invoice history + "Open in Stripe", and "All clients" returns to the table. Light + dark.

- [ ] **Step 5: Commit**

```bash
git add src/components/analytics/billing/ClientBillingDetail.tsx "src/app/(dashboard)/analytics/billing/page.tsx"
git commit -m "feat(billing): per-client billing drill-down via ?client deep-link

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 8: Send-invoice modal + wiring

A client-side modal that builds line items, calls `sendClientInvoice`, and surfaces the hosted-invoice URL on success. Mounted in the drill-down header.

**Files:**
- Create: `src/components/analytics/billing/SendInvoiceModal.tsx`
- Modify: `src/components/analytics/billing/ClientBillingDetail.tsx`

**Interfaces:**
- Consumes: `sendClientInvoice`, `SendInvoiceResult` (Task 5).
- Produces: `SendInvoiceModal({ clientAccountId, clientName }: { clientAccountId: string; clientName: string })`.

- [ ] **Step 1: Modal component**

```tsx
// src/components/analytics/billing/SendInvoiceModal.tsx
"use client";

import { useState, useTransition } from "react";
import { Plus, Trash2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { sendClientInvoice } from "@/actions/stripe";

type Line = { description: string; amount: string };

export function SendInvoiceModal({
  clientAccountId,
  clientName,
}: {
  clientAccountId: string;
  clientName: string;
}) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<Line[]>([{ description: "", amount: "" }]);
  const [days, setDays] = useState("7");
  const [memo, setMemo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sentUrl, setSentUrl] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const submit = () => {
    setError(null);
    const lineItems = lines.map((l) => ({
      description: l.description.trim(),
      amountCents: Math.round(parseFloat(l.amount || "0") * 100),
    }));
    startTransition(async () => {
      try {
        const res = await sendClientInvoice(clientAccountId, lineItems, {
          daysUntilDue: parseInt(days, 10) || 7,
          memo: memo.trim() || undefined,
        });
        setSentUrl(res.hostedInvoiceUrl ?? "");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to send invoice.");
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setSentUrl(null); setError(null); } }}>
      <DialogTrigger asChild>
        <Button size="sm" className="gap-1.5">
          <Send className="h-3.5 w-3.5" /> Send invoice
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Send invoice · {clientName}</DialogTitle>
        </DialogHeader>

        {sentUrl !== null ? (
          <div className="py-4 text-[13px]">
            <p className="text-emerald-400 font-medium">Invoice sent.</p>
            {sentUrl && (
              <a href={sentUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-primary hover:underline">
                Open hosted invoice ↗
              </a>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-2">
              {lines.map((l, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={l.description}
                    onChange={(e) => setLine(i, { description: e.target.value })}
                    placeholder="Description (e.g. SEO — July)"
                    className="flex-1 rounded-lg border border-border/60 bg-card/50 px-3 h-9 text-[13px] outline-none focus:border-primary/50"
                  />
                  <input
                    value={l.amount}
                    onChange={(e) => setLine(i, { amount: e.target.value })}
                    placeholder="0.00"
                    inputMode="decimal"
                    className="w-24 rounded-lg border border-border/60 bg-card/50 px-3 h-9 text-[13px] text-right tabular-nums outline-none focus:border-primary/50"
                  />
                  {lines.length > 1 && (
                    <button type="button" onClick={() => setLines((p) => p.filter((_, idx) => idx !== i))} className="text-muted-foreground hover:text-rose-400">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
              <button type="button" onClick={() => setLines((p) => [...p, { description: "", amount: "" }])} className="inline-flex items-center gap-1 text-[12px] text-primary hover:underline w-fit">
                <Plus className="h-3.5 w-3.5" /> Add line
              </button>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[12px] text-muted-foreground">Due in</label>
              <input value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" className="w-16 rounded-lg border border-border/60 bg-card/50 px-2 h-8 text-[13px] text-right tabular-nums outline-none focus:border-primary/50" />
              <span className="text-[12px] text-muted-foreground">days</span>
            </div>

            <textarea value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="Memo (optional)" rows={2} className="rounded-lg border border-border/60 bg-card/50 px-3 py-2 text-[13px] outline-none focus:border-primary/50 resize-none" />

            {error && <p className="text-[12.5px] text-rose-400">{error}</p>}

            <Button onClick={submit} disabled={pending} className="gap-1.5">
              <Send className="h-3.5 w-3.5" /> {pending ? "Sending…" : "Send invoice"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
```
> Confirm the dialog primitive path is `@/components/ui/dialog` (shadcn). If the repo uses a `Sheet` instead, match whatever the codebase already uses for modals.

- [ ] **Step 2: Mount it in the drill-down header**

In `src/components/analytics/billing/ClientBillingDetail.tsx`, import and mount the modal where the Task-7 comment placeholder sits:
```tsx
import { SendInvoiceModal } from "./SendInvoiceModal";
```
Replace `{/* Send-invoice trigger is mounted here in Task 8. */}` with:
```tsx
<SendInvoiceModal clientAccountId={account.id} clientName={account.businessName} />
```

- [ ] **Step 3: Verify types + lint**

Run: `npx tsc --noEmit` → no errors.
Run: `npm run lint` → no new errors.

- [ ] **Step 4: Manual check (ask the user)**

Ask the user (with a Stripe **test** key) to open a client drill-down → Send invoice → add a line ("Test — $10") → send → confirm success + hosted-invoice link, and that a previously non-Stripe client now shows a `stripeCustomerId` (customer created). Light + dark.

- [ ] **Step 5: Commit**

```bash
git add src/components/analytics/billing/SendInvoiceModal.tsx src/components/analytics/billing/ClientBillingDetail.tsx
git commit -m "feat(billing): send-invoice modal wired into drill-down

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 9: Admin-only "Billing" sidebar item

Adds a "Billing" nav entry under the Analytics group, visible to ADMIN only.

**Files:**
- Modify: `src/components/shared/sidebar.tsx`

**Interfaces:**
- Consumes: existing `analyticsItems` array + role flags (`isAdminOrManager`, and whatever admin flag exists).

- [ ] **Step 1: Find the admin flag**

Read `src/components/shared/sidebar.tsx` around the `analyticsItems` definition (~line 239). Identify the role variable in scope (there's `isAdminOrManager`; confirm whether an `isAdmin` boolean exists — if not, derive one from the same role source, e.g. `const isAdmin = role === "ADMIN";`).

- [ ] **Step 2: Add the Billing entry (admin only)**

Change the admin/manager branch of `analyticsItems` so ADMINs also get Billing. Import `CreditCard` is likely already imported (used for the CLIENT "My Plan" item) — reuse it, or import `Wallet` from lucide. Example:
```tsx
const analyticsItems: NavItemDef[] = isAdminOrManager
  ? [
      { title: "Dashboard", href: "/analytics", icon: BarChart3 },
      { title: "Clients", href: "/analytics/clients", icon: Building2 },
      ...(isAdmin ? [{ title: "Billing", href: "/analytics/billing", icon: CreditCard }] : []),
    ]
  : isClient && clientProjects.length > 0
    ? [ /* ...unchanged... */ ]
    : [];
```
> If `isAdmin` isn't already defined in the component, add `const isAdmin = role === "ADMIN";` next to the other role booleans (match how `isClient` / `isAdminOrManager` are derived — the role likely comes from a session/props value already in scope).

- [ ] **Step 3: Verify types + lint**

Run: `npx tsc --noEmit` → no errors.
Run: `npm run lint` → no new errors.

- [ ] **Step 4: Manual check (ask the user)**

Ask the user to confirm the "Billing" item appears under Analytics for ADMIN and is absent for MANAGER/MEMBER/CLIENT. Light + dark.

- [ ] **Step 5: Commit**

```bash
git add src/components/shared/sidebar.tsx
git commit -m "feat(billing): admin-only Billing sidebar item

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Notes for the implementer

- **`billing-ui.tsx` location:** Task 2 creates it at `src/components/analytics/billing/billing-ui.tsx` and ClientsTable imports from there. Tasks 6–7 import from the same path. If you execute out of order, create that file first.
- **Stripe SDK shape drift:** the codebase already handles SDK v22 quirks (`current_period_end` moved onto items, `paid` dropped from invoices) in `snapshot.ts`. Task 4's mapper mirrors those exact fallbacks — keep them.
- **No Stripe key locally?** Every surface degrades: `getStripe()` → null, portfolio → zeros, drill-down → "No billing data", send → throws "Stripe is not configured." The page renders the not-configured banner. You can still tsc/lint everything.
- **Migration reconciliation is out of scope** — do not build spreadsheet/Gmail import. `stripeCustomerId` on `ClientAccount` is the only linkage, and Task 5 populates it on first send.
