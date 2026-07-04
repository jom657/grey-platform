# Live Stripe Billing Status Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Clients Page billing pill reflect live Stripe payment state (subscriptions + one-off invoices) instead of manually-entered status.

**Architecture:** A read-only Stripe layer (`src/lib/stripe/`) does one batched account-wide fetch, caches it in-process ~10 min, and a pure `derive.ts` maps each customer's subscriptions + invoices to a `LiveBillingStatus`. `ClientAccount.stripeCustomerId` links a client to a Stripe customer (hybrid: auto-suggest + admin confirm). The Clients Page reads the derived status per row and shows MRR / last payment / next invoice on expand. Falls back silently to today's manual pills when `STRIPE_SECRET_KEY` is unset.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Prisma 7 + Postgres, `stripe` Node SDK, Jest (ts-jest, node env), React 19 client components.

## Global Constraints

- Path alias: `@/*` → `src/*`.
- Prisma generated client is imported as `@prisma/client` (types) / `@/lib/prisma` (instance).
- Server actions must gate access — Stripe actions use `requireAdminOrManager()` from `@/lib/agents/auth`.
- When `STRIPE_SECRET_KEY` is unset the feature is a **silent no-op** — never throw into a page render; fall back to manual pills.
- Money from Stripe is in **cents (integer)**; keep cents end-to-end, format only at display.
- In-process cache pattern: `globalThis` singleton `Map` with a TTL timestamp (mirror `src/lib/pagespeed/api.ts`).
- Tests live in `src/**/__tests__/*.test.ts`, run with `npx jest <path>`.
- Recency window constant: `RECENCY_WINDOW_DAYS = 35`.
- Commit trailer: `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`.
- **Do not push.** Per repo policy commits are local-only unless the user says otherwise.

---

### Task 1: Install SDK + config gate

**Files:**
- Modify: `package.json` (add `stripe` dependency)
- Create: `src/lib/stripe/client.ts`
- Modify: `CLAUDE.md` (Environment Variables section — document `STRIPE_SECRET_KEY`)

**Interfaces:**
- Produces: `getStripe(): Stripe | null` (null when unconfigured), `isStripeConfigured(): boolean`

- [ ] **Step 1: Install the Stripe SDK**

Run: `npm install stripe`
Expected: `stripe` appears in `package.json` dependencies, no peer-dep errors.

- [ ] **Step 2: Write the config-gate module**

Create `src/lib/stripe/client.ts`:

```ts
import Stripe from "stripe";

// Read-only Stripe client for the Clients Page billing status. Keyed off
// STRIPE_SECRET_KEY; when unset the whole feature is a silent no-op and the
// page falls back to manual pills. Mirrors isPageSpeedConfigured().

const globalForStripe = globalThis as unknown as {
  stripeClient: Stripe | null | undefined;
};

export function isStripeConfigured(): boolean {
  return !!process.env.STRIPE_SECRET_KEY;
}

export function getStripe(): Stripe | null {
  if (!isStripeConfigured()) return null;
  if (globalForStripe.stripeClient === undefined) {
    globalForStripe.stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY!);
  }
  return globalForStripe.stripeClient;
}
```

- [ ] **Step 3: Document the env var**

In `CLAUDE.md`, under the Environment Variables block, add:

```env
# Stripe — live billing status on the Clients Page. When unset, the Clients
# Page falls back to manually-entered billing pills (silent no-op).
STRIPE_SECRET_KEY="sk_live_..."
# Reserved for the future webhook phase — unused today.
# STRIPE_WEBHOOK_SECRET="whsec_..."
```

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json src/lib/stripe/client.ts CLAUDE.md
git commit -m "feat(stripe): add SDK + config gate for billing status"
```

---

### Task 2: Types + pure status derivation (TDD core)

**Files:**
- Create: `src/lib/stripe/types.ts`
- Create: `src/lib/stripe/derive.ts`
- Test: `src/lib/stripe/__tests__/derive.test.ts`

**Interfaces:**
- Produces:
  - `type LiveBillingStatus = "PAYING" | "PAST_DUE" | "LAPSED" | "CANCELED"`
  - `type StripeSub = { status: string; intervalCents: number; interval: "day" | "week" | "month" | "year"; intervalCount: number; currentPeriodEnd: number | null }` (`currentPeriodEnd` is a unix-seconds timestamp)
  - `type StripeInvoice = { status: string; paid: boolean; amountDueCents: number; amountPaidCents: number; created: number; dueDate: number | null }`
  - `type StripeCustomerSnapshot = { customerId: string; delinquent: boolean; subscriptions: StripeSub[]; invoices: StripeInvoice[] }`
  - `type LiveBillingDetail = { status: LiveBillingStatus; mrrCents: number | null; lastPaymentCents: number | null; lastPaymentAt: number | null; nextInvoiceAt: number | null; pastDueCents: number }`
  - `deriveBillingStatus(snap: StripeCustomerSnapshot, nowMs: number): LiveBillingDetail`
  - `RECENCY_WINDOW_DAYS = 35`

- [ ] **Step 1: Write the types module**

Create `src/lib/stripe/types.ts`:

```ts
export type LiveBillingStatus = "PAYING" | "PAST_DUE" | "LAPSED" | "CANCELED";

export type StripeInterval = "day" | "week" | "month" | "year";

// Normalized subscription — only the fields derivation needs. `intervalCents`
// is the per-cycle amount (sum of items) in cents.
export type StripeSub = {
  status: string; // active | trialing | past_due | unpaid | canceled | ...
  intervalCents: number;
  interval: StripeInterval;
  intervalCount: number;
  currentPeriodEnd: number | null; // unix seconds
};

// Normalized invoice — only what derivation needs.
export type StripeInvoice = {
  status: string; // paid | open | draft | uncollectible | void
  paid: boolean;
  amountDueCents: number;
  amountPaidCents: number;
  created: number; // unix seconds
  dueDate: number | null; // unix seconds
};

export type StripeCustomerSnapshot = {
  customerId: string;
  delinquent: boolean;
  subscriptions: StripeSub[];
  invoices: StripeInvoice[];
};

export type LiveBillingDetail = {
  status: LiveBillingStatus;
  mrrCents: number | null; // monthly-equivalent recurring, null if no active sub
  lastPaymentCents: number | null;
  lastPaymentAt: number | null; // unix seconds
  nextInvoiceAt: number | null; // unix seconds
  pastDueCents: number;
};
```

- [ ] **Step 2: Write the failing tests**

Create `src/lib/stripe/__tests__/derive.test.ts`:

```ts
import { deriveBillingStatus, RECENCY_WINDOW_DAYS } from "../derive";
import type { StripeCustomerSnapshot } from "../types";

const NOW = Date.UTC(2026, 6, 4); // 2026-07-04
const secs = (ms: number) => Math.floor(ms / 1000);
const daysAgo = (n: number) => secs(NOW - n * 86_400_000);

function snap(p: Partial<StripeCustomerSnapshot>): StripeCustomerSnapshot {
  return {
    customerId: "cus_1",
    delinquent: false,
    subscriptions: [],
    invoices: [],
    ...p,
  };
}

test("active subscription → PAYING with monthly MRR", () => {
  const d = deriveBillingStatus(
    snap({
      subscriptions: [
        {
          status: "active",
          intervalCents: 259700,
          interval: "month",
          intervalCount: 1,
          currentPeriodEnd: daysAgo(-20),
        },
      ],
    }),
    NOW
  );
  expect(d.status).toBe("PAYING");
  expect(d.mrrCents).toBe(259700);
  expect(d.nextInvoiceAt).toBe(daysAgo(-20));
});

test("weekly subscription normalizes MRR to monthly-equivalent", () => {
  const d = deriveBillingStatus(
    snap({
      subscriptions: [
        {
          status: "active",
          intervalCents: 40000, // $400/wk
          interval: "week",
          intervalCount: 1,
          currentPeriodEnd: null,
        },
      ],
    }),
    NOW
  );
  // 40000 * 52 / 12 = 173333.33 → round to 173333
  expect(d.mrrCents).toBe(173333);
});

test("past_due subscription → PAST_DUE", () => {
  const d = deriveBillingStatus(
    snap({
      subscriptions: [
        {
          status: "past_due",
          intervalCents: 39700,
          interval: "month",
          intervalCount: 1,
          currentPeriodEnd: null,
        },
      ],
    }),
    NOW
  );
  expect(d.status).toBe("PAST_DUE");
});

test("delinquent customer with overdue open invoice → PAST_DUE + pastDueCents", () => {
  const d = deriveBillingStatus(
    snap({
      delinquent: true,
      invoices: [
        {
          status: "open",
          paid: false,
          amountDueCents: 50000,
          amountPaidCents: 0,
          created: daysAgo(10),
          dueDate: daysAgo(3),
        },
      ],
    }),
    NOW
  );
  expect(d.status).toBe("PAST_DUE");
  expect(d.pastDueCents).toBe(50000);
});

test("invoice-only, recent paid invoice → PAYING (one-off)", () => {
  const d = deriveBillingStatus(
    snap({
      invoices: [
        {
          status: "paid",
          paid: true,
          amountDueCents: 20000,
          amountPaidCents: 20000,
          created: daysAgo(10),
          dueDate: null,
        },
      ],
    }),
    NOW
  );
  expect(d.status).toBe("PAYING");
  expect(d.mrrCents).toBeNull();
  expect(d.lastPaymentCents).toBe(20000);
  expect(d.lastPaymentAt).toBe(daysAgo(10));
});

test("invoice-only, last paid invoice older than window → LAPSED", () => {
  const d = deriveBillingStatus(
    snap({
      invoices: [
        {
          status: "paid",
          paid: true,
          amountDueCents: 20000,
          amountPaidCents: 20000,
          created: daysAgo(RECENCY_WINDOW_DAYS + 5),
          dueDate: null,
        },
      ],
    }),
    NOW
  );
  expect(d.status).toBe("LAPSED");
});

test("canceled subscription, no recent invoice → CANCELED", () => {
  const d = deriveBillingStatus(
    snap({
      subscriptions: [
        {
          status: "canceled",
          intervalCents: 39700,
          interval: "month",
          intervalCount: 1,
          currentPeriodEnd: null,
        },
      ],
    }),
    NOW
  );
  expect(d.status).toBe("CANCELED");
});

test("no data at all → LAPSED (never paid, no sub)", () => {
  const d = deriveBillingStatus(snap({}), NOW);
  expect(d.status).toBe("LAPSED");
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npx jest src/lib/stripe/__tests__/derive.test.ts`
Expected: FAIL — `deriveBillingStatus`/`RECENCY_WINDOW_DAYS` not defined.

- [ ] **Step 4: Implement the derivation**

Create `src/lib/stripe/derive.ts`:

```ts
import type {
  LiveBillingDetail,
  LiveBillingStatus,
  StripeCustomerSnapshot,
  StripeInterval,
  StripeInvoice,
  StripeSub,
} from "./types";

export const RECENCY_WINDOW_DAYS = 35;

const ACTIVE_SUB = new Set(["active", "trialing"]);
const DELINQUENT_SUB = new Set(["past_due", "unpaid"]);

// Months per one interval unit — used to normalize any cadence to monthly.
const MONTHS_PER: Record<StripeInterval, number> = {
  day: 12 / 365,
  week: 12 / 52,
  month: 1,
  year: 12,
};

function monthlyEquivalentCents(sub: StripeSub): number {
  const perCycleMonths = MONTHS_PER[sub.interval] * sub.intervalCount;
  if (perCycleMonths <= 0) return sub.intervalCents;
  return Math.round(sub.intervalCents / perCycleMonths);
}

function latestPaidInvoice(invoices: StripeInvoice[]): StripeInvoice | null {
  let best: StripeInvoice | null = null;
  for (const inv of invoices) {
    if (!inv.paid) continue;
    if (!best || inv.created > best.created) best = inv;
  }
  return best;
}

function overdueOpenTotalCents(invoices: StripeInvoice[], nowSecs: number): number {
  let total = 0;
  for (const inv of invoices) {
    const isOpen = inv.status === "open" || (!inv.paid && inv.status !== "void" && inv.status !== "draft");
    const overdue = inv.dueDate != null && inv.dueDate < nowSecs;
    if (isOpen && overdue) total += inv.amountDueCents - inv.amountPaidCents;
  }
  return total;
}

export function deriveBillingStatus(
  snap: StripeCustomerSnapshot,
  nowMs: number
): LiveBillingDetail {
  const nowSecs = Math.floor(nowMs / 1000);
  const windowSecs = RECENCY_WINDOW_DAYS * 86_400;

  const activeSub = snap.subscriptions.find((s) => ACTIVE_SUB.has(s.status));
  const delinquentSub = snap.subscriptions.find((s) => DELINQUENT_SUB.has(s.status));
  const canceledSub = snap.subscriptions.find((s) => s.status === "canceled");

  const paid = latestPaidInvoice(snap.invoices);
  const pastDueCents = overdueOpenTotalCents(snap.invoices, nowSecs);
  const paidWithinWindow = paid != null && nowSecs - paid.created <= windowSecs;

  const mrrCents = activeSub ? monthlyEquivalentCents(activeSub) : null;
  const nextInvoiceAt = activeSub?.currentPeriodEnd ?? null;

  let status: LiveBillingStatus;
  if (delinquentSub || snap.delinquent || pastDueCents > 0) {
    status = "PAST_DUE";
  } else if (activeSub || paidWithinWindow) {
    status = "PAYING";
  } else if (canceledSub) {
    status = "CANCELED";
  } else {
    status = "LAPSED";
  }

  return {
    status,
    mrrCents,
    lastPaymentCents: paid ? paid.amountPaidCents : null,
    lastPaymentAt: paid ? paid.created : null,
    nextInvoiceAt,
    pastDueCents,
  };
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx jest src/lib/stripe/__tests__/derive.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 6: Commit**

```bash
git add src/lib/stripe/types.ts src/lib/stripe/derive.ts src/lib/stripe/__tests__/derive.test.ts
git commit -m "feat(stripe): pure billing-status derivation with tests"
```

---

### Task 3: Schema — link ClientAccount to a Stripe customer

**Files:**
- Modify: `prisma/schema.prisma` (add `stripeCustomerId` to `ClientAccount`)
- Create: migration `prisma/migrations/<ts>_add_client_stripe_customer/migration.sql`

**Interfaces:**
- Produces: `ClientAccount.stripeCustomerId: String | null`

- [ ] **Step 1: Add the column to the model**

In `prisma/schema.prisma`, inside `model ClientAccount`, add near the other external-id fields (`ghlLocationId`, `magnetClientId`):

```prisma
  stripeCustomerId  String?
```

And add to the model's index block:

```prisma
  @@index([stripeCustomerId])
```

- [ ] **Step 2: Create the migration**

Run: `npx prisma migrate dev --name add_client_stripe_customer`
Expected: new migration folder created; `ADD COLUMN "stripeCustomerId"` + `CREATE INDEX`; Prisma client regenerates.

- [ ] **Step 3: Validate**

Run: `npx prisma validate && npx tsc --noEmit`
Expected: schema valid, no type errors.

- [ ] **Step 4: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(stripe): add ClientAccount.stripeCustomerId link column"
```

---

### Task 4: Batched account snapshot + cache

**Files:**
- Create: `src/lib/stripe/snapshot.ts`
- Test: `src/lib/stripe/__tests__/snapshot.test.ts`

**Interfaces:**
- Consumes: `getStripe()` from `./client`; normalized types + `StripeCustomerSnapshot` from `./types`
- Produces:
  - `getAccountSnapshot(force?: boolean): Promise<Map<string, StripeCustomerSnapshot>>`
  - `normalizeStripeData(subs, invoices, customers): Map<string, StripeCustomerSnapshot>` (exported pure fn, unit-tested)

- [ ] **Step 1: Write the failing test for the pure normalizer**

Create `src/lib/stripe/__tests__/snapshot.test.ts`:

```ts
import { normalizeStripeData } from "../snapshot";

test("normalizes subs + invoices + delinquent flag, keyed by customer", () => {
  const subs = [
    {
      customer: "cus_A",
      status: "active",
      items: { data: [{ price: { unit_amount: 259700, recurring: { interval: "month", interval_count: 1 } }, quantity: 1 }] },
      current_period_end: 1_800_000_000,
    },
  ];
  const invoices = [
    {
      customer: "cus_B",
      status: "paid",
      paid: true,
      amount_due: 20000,
      amount_paid: 20000,
      created: 1_790_000_000,
      due_date: null,
    },
  ];
  const customers = [
    { id: "cus_A", delinquent: false },
    { id: "cus_B", delinquent: false },
  ];

  const map = normalizeStripeData(subs as never, invoices as never, customers as never);

  expect(map.get("cus_A")!.subscriptions[0]).toMatchObject({
    status: "active",
    intervalCents: 259700,
    interval: "month",
    intervalCount: 1,
    currentPeriodEnd: 1_800_000_000,
  });
  expect(map.get("cus_B")!.invoices[0]).toMatchObject({
    status: "paid",
    paid: true,
    amountDueCents: 20000,
    amountPaidCents: 20000,
  });
});

test("sums multiple subscription items into intervalCents", () => {
  const subs = [
    {
      customer: "cus_A",
      status: "active",
      items: {
        data: [
          { price: { unit_amount: 10000, recurring: { interval: "month", interval_count: 1 } }, quantity: 2 },
          { price: { unit_amount: 5000, recurring: { interval: "month", interval_count: 1 } }, quantity: 1 },
        ],
      },
      current_period_end: null,
    },
  ];
  const map = normalizeStripeData(subs as never, [] as never, [{ id: "cus_A", delinquent: false }] as never);
  expect(map.get("cus_A")!.subscriptions[0].intervalCents).toBe(25000); // 10000*2 + 5000
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/stripe/__tests__/snapshot.test.ts`
Expected: FAIL — `normalizeStripeData` not defined.

- [ ] **Step 3: Implement snapshot + normalizer**

Create `src/lib/stripe/snapshot.ts`:

```ts
import type Stripe from "stripe";
import { getStripe } from "./client";
import type {
  StripeCustomerSnapshot,
  StripeInterval,
  StripeInvoice,
  StripeSub,
} from "./types";

const CACHE_TTL_MS = 10 * 60 * 1000;

const globalForSnap = globalThis as unknown as {
  stripeSnap: { at: number; map: Map<string, StripeCustomerSnapshot> } | undefined;
};

function emptySnap(customerId: string): StripeCustomerSnapshot {
  return { customerId, delinquent: false, subscriptions: [], invoices: [] };
}

function ensure(
  map: Map<string, StripeCustomerSnapshot>,
  customerId: string
): StripeCustomerSnapshot {
  let s = map.get(customerId);
  if (!s) {
    s = emptySnap(customerId);
    map.set(customerId, s);
  }
  return s;
}

function customerIdOf(v: string | { id: string } | null): string | null {
  if (!v) return null;
  return typeof v === "string" ? v : v.id;
}

/** Pure: fold raw Stripe lists into per-customer snapshots. Unit-tested. */
export function normalizeStripeData(
  subs: Stripe.Subscription[],
  invoices: Stripe.Invoice[],
  customers: Stripe.Customer[]
): Map<string, StripeCustomerSnapshot> {
  const map = new Map<string, StripeCustomerSnapshot>();

  for (const c of customers) {
    ensure(map, c.id).delinquent = !!c.delinquent;
  }

  for (const sub of subs) {
    const cid = customerIdOf(sub.customer as never);
    if (!cid) continue;
    let intervalCents = 0;
    let interval: StripeInterval = "month";
    let intervalCount = 1;
    for (const item of sub.items?.data ?? []) {
      const price = item.price;
      const qty = item.quantity ?? 1;
      intervalCents += (price?.unit_amount ?? 0) * qty;
      if (price?.recurring) {
        interval = price.recurring.interval as StripeInterval;
        intervalCount = price.recurring.interval_count ?? 1;
      }
    }
    const normalized: StripeSub = {
      status: sub.status,
      intervalCents,
      interval,
      intervalCount,
      currentPeriodEnd:
        (sub as unknown as { current_period_end: number | null }).current_period_end ?? null,
    };
    ensure(map, cid).subscriptions.push(normalized);
  }

  for (const inv of invoices) {
    const cid = customerIdOf(inv.customer as never);
    if (!cid) continue;
    const normalized: StripeInvoice = {
      status: inv.status ?? "draft",
      paid: !!inv.paid,
      amountDueCents: inv.amount_due ?? 0,
      amountPaidCents: inv.amount_paid ?? 0,
      created: inv.created,
      dueDate: inv.due_date ?? null,
    };
    ensure(map, cid).invoices.push(normalized);
  }

  return map;
}

/**
 * One batched account-wide read of subscriptions + recent invoices +
 * customer delinquency, cached in-process ~10 min. Returns an empty map when
 * Stripe is unconfigured. Never throws — callers get an empty map on failure.
 */
export async function getAccountSnapshot(
  force = false
): Promise<Map<string, StripeCustomerSnapshot>> {
  const stripe = getStripe();
  if (!stripe) return new Map();

  const cached = globalForSnap.stripeSnap;
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.map;
  }

  try {
    const [subs, invoices, customers] = await Promise.all([
      stripe.subscriptions.list({ status: "all", limit: 100 }),
      stripe.invoices.list({ limit: 100 }),
      stripe.customers.list({ limit: 100 }),
    ]);
    const map = normalizeStripeData(subs.data, invoices.data, customers.data);
    globalForSnap.stripeSnap = { at: Date.now(), map };
    return map;
  } catch (err) {
    console.error("[stripe] snapshot fetch failed:", err);
    return cached?.map ?? new Map();
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/lib/stripe/__tests__/snapshot.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors. (If the Stripe types flag `current_period_end`, the cast in the normalizer handles it — do not add `as any` elsewhere.)

- [ ] **Step 6: Commit**

```bash
git add src/lib/stripe/snapshot.ts src/lib/stripe/__tests__/snapshot.test.ts
git commit -m "feat(stripe): batched account snapshot + cache"
```

---

### Task 5: Server actions — list, suggest, link

**Files:**
- Create: `src/actions/stripe.ts`

**Interfaces:**
- Consumes: `requireAdminOrManager()` from `@/lib/agents/auth`, `prisma` from `@/lib/prisma`, `getStripe`/`isStripeConfigured` from `@/lib/stripe/client`
- Produces:
  - `type StripeCustomerOption = { id: string; name: string | null; email: string | null; delinquent: boolean }`
  - `listStripeCustomers(): Promise<StripeCustomerOption[]>`
  - `suggestStripeMatch(clientAccountId: string): Promise<StripeCustomerOption | null>`
  - `setClientStripeCustomer(clientAccountId: string, stripeCustomerId: string | null): Promise<void>`

- [ ] **Step 1: Write the actions module**

Create `src/actions/stripe.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getStripe, isStripeConfigured } from "@/lib/stripe/client";

export type StripeCustomerOption = {
  id: string;
  name: string | null;
  email: string | null;
  delinquent: boolean;
};

/** All Stripe customers for the picker. Empty when unconfigured. */
export async function listStripeCustomers(): Promise<StripeCustomerOption[]> {
  await requireAdminOrManager();
  const stripe = getStripe();
  if (!stripe) return [];
  const res = await stripe.customers.list({ limit: 100 });
  return res.data.map((c) => ({
    id: c.id,
    name: c.name ?? null,
    email: c.email ?? null,
    delinquent: !!c.delinquent,
  }));
}

function norm(s: string | null | undefined): string {
  return (s ?? "").trim().toLowerCase();
}

/** Best auto-suggested Stripe customer for one client: email exact, else
 *  business-name substring. Null when none confidently matches. */
export async function suggestStripeMatch(
  clientAccountId: string
): Promise<StripeCustomerOption | null> {
  await requireAdminOrManager();
  if (!isStripeConfigured()) return null;

  const account = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, contactEmail: true },
  });
  if (!account) return null;

  const customers = await listStripeCustomers();
  const email = norm(account.contactEmail);
  if (email) {
    const byEmail = customers.find((c) => norm(c.email) === email);
    if (byEmail) return byEmail;
  }
  const biz = norm(account.businessName);
  if (biz.length >= 3) {
    const byName = customers.find((c) => {
      const n = norm(c.name);
      return n && (n.includes(biz) || biz.includes(n));
    });
    if (byName) return byName ?? null;
  }
  return null;
}

/** Pin (or clear) the Stripe customer for a client account. */
export async function setClientStripeCustomer(
  clientAccountId: string,
  stripeCustomerId: string | null
): Promise<void> {
  await requireAdminOrManager();
  await prisma.clientAccount.update({
    where: { id: clientAccountId },
    data: { stripeCustomerId },
  });
  revalidatePath("/analytics/clients");
}
```

- [ ] **Step 2: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/actions/stripe.ts
git commit -m "feat(stripe): server actions to list/suggest/link customers"
```

---

### Task 6: Fold live billing into the Clients read

**Files:**
- Modify: `src/actions/clients.ts` (add `liveBilling` to `ClientAccountWithProject`)

**Interfaces:**
- Consumes: `getAccountSnapshot` from `@/lib/stripe/snapshot`, `deriveBillingStatus` from `@/lib/stripe/derive`, `LiveBillingDetail` from `@/lib/stripe/types`
- Produces: `ClientAccountWithProject.liveBilling: LiveBillingDetail | null`

- [ ] **Step 1: Extend the type + imports**

In `src/actions/clients.ts`, add imports near the top:

```ts
import { getAccountSnapshot } from "@/lib/stripe/snapshot";
import { deriveBillingStatus } from "@/lib/stripe/derive";
import type { LiveBillingDetail } from "@/lib/stripe/types";
```

Add `stripeCustomerId` awareness (it's already on `ClientAccount`, so it flows through `...rest`) and extend the exported type:

```ts
export type ClientAccountWithProject = ClientAccount & {
  linkedProject: LinkedProject;
  servicePlans: ServiceSummary[];
  billing: BillingRollup;
  liveBilling: LiveBillingDetail | null;
};
```

- [ ] **Step 2: Thread the snapshot through `withProject`**

Change `withProject` to accept an optional resolved live-billing detail (keep it pure — the snapshot lookup happens in the callers):

```ts
function withProject(
  account: AccountRow,
  liveBilling: LiveBillingDetail | null = null
): ClientAccountWithProject {
  const { project, clientServices, ...rest } = account;
  const servicePlans = summarizeServices(clientServices);
  return {
    ...rest,
    linkedProject: project ? { id: project.id, name: project.name } : null,
    servicePlans,
    billing: rollupBilling(servicePlans),
    liveBilling,
  };
}
```

- [ ] **Step 3: Resolve live billing in `listClientAccounts`**

Replace the body of `listClientAccounts`:

```ts
export async function listClientAccounts(): Promise<ClientAccountWithProject[]> {
  await requireAdminOrManager();
  const rows = await prisma.clientAccount.findMany({
    include: ACCOUNT_INCLUDE,
    orderBy: { businessName: "asc" },
  });
  const snapshot = await getAccountSnapshot();
  const now = Date.now();
  return rows.map((row) => {
    const snap = row.stripeCustomerId ? snapshot.get(row.stripeCustomerId) : undefined;
    const live = snap ? deriveBillingStatus(snap, now) : null;
    return withProject(row, live);
  });
}
```

- [ ] **Step 4: Backfill the other `withProject` call sites**

`getClientAccount` and `returnWithProject` also call `withProject`. For those single-account reads, resolve live billing the same way. In `getClientAccount`:

```ts
export async function getClientAccount(
  id: string
): Promise<ClientAccountWithProject | null> {
  await requireAdminOrManager();
  const row = await prisma.clientAccount.findUnique({
    where: { id },
    include: ACCOUNT_INCLUDE,
  });
  if (!row) return null;
  const snapshot = await getAccountSnapshot();
  const snap = row.stripeCustomerId ? snapshot.get(row.stripeCustomerId) : undefined;
  return withProject(row, snap ? deriveBillingStatus(snap, Date.now()) : null);
}
```

In `returnWithProject` (used after create/update — Stripe link rarely set here; pass `null` to avoid an extra fetch on the write path):

```ts
async function returnWithProject(id: string): Promise<ClientAccountWithProject> {
  const row = await prisma.clientAccount.findUnique({
    where: { id },
    include: ACCOUNT_INCLUDE,
  });
  if (!row) throw new Error(`ClientAccount ${id} not found`);
  return withProject(row, null);
}
```

- [ ] **Step 5: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors — every `withProject` call now compiles with the new optional arg.

- [ ] **Step 6: Commit**

```bash
git add src/actions/clients.ts
git commit -m "feat(stripe): resolve live billing per client in list read"
```

---

### Task 7: Stripe customer picker component

**Files:**
- Create: `src/components/analytics/clients/StripeCustomerPicker.tsx`

**Interfaces:**
- Consumes: `listStripeCustomers`, `suggestStripeMatch`, `setClientStripeCustomer`, `StripeCustomerOption` from `@/actions/stripe`
- Produces: `<StripeCustomerPicker clientAccountId currentCustomerId currentCustomerName />` (client component)

- [ ] **Step 1: Write the component**

Create `src/components/analytics/clients/StripeCustomerPicker.tsx` (mirrors `CrmLocationPicker`'s lazy-load popover):

```tsx
"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, CreditCard, Loader2, Search, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  listStripeCustomers,
  suggestStripeMatch,
  setClientStripeCustomer,
  type StripeCustomerOption,
} from "@/actions/stripe";
import { cn } from "@/lib/utils";

type Props = {
  clientAccountId: string;
  currentCustomerId: string | null;
  currentCustomerName: string | null;
};

export function StripeCustomerPicker({
  clientAccountId,
  currentCustomerId,
  currentCustomerName,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<StripeCustomerOption[] | null>(null);
  const [suggestedId, setSuggestedId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open || options !== null) return;
    let cancelled = false;
    (async () => {
      const [list, suggestion] = await Promise.all([
        listStripeCustomers(),
        currentCustomerId ? Promise.resolve(null) : suggestStripeMatch(clientAccountId),
      ]);
      if (cancelled) return;
      setOptions(list);
      setSuggestedId(suggestion?.id ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, options, clientAccountId, currentCustomerId]);

  function choose(id: string | null) {
    startTransition(async () => {
      await setClientStripeCustomer(clientAccountId, id);
      setOpen(false);
      router.refresh();
    });
  }

  const label = currentCustomerId
    ? currentCustomerName ?? currentCustomerId
    : "Link Stripe customer";

  const filtered = (options ?? []).filter((c) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return (
      (c.name ?? "").toLowerCase().includes(q) ||
      (c.email ?? "").toLowerCase().includes(q)
    );
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 gap-1.5 text-[12px]">
          <CreditCard className="h-3.5 w-3.5" />
          <span className="truncate max-w-[180px]">{label}</span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-0" align="start">
        <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
          <Search className="h-3.5 w-3.5 opacity-60" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search customers…"
            className="w-full bg-transparent text-[13px] outline-none"
          />
        </div>
        <div className="max-h-[260px] overflow-auto py-1">
          {options === null ? (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="h-4 w-4 animate-spin opacity-60" />
            </div>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-4 text-center text-[12px] text-muted-foreground">
              No customers found.
            </p>
          ) : (
            filtered.map((c) => (
              <button
                key={c.id}
                onClick={() => choose(c.id)}
                disabled={pending}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px] hover:bg-foreground/5",
                  c.id === currentCustomerId && "bg-foreground/5"
                )}
              >
                <span className="flex-1 truncate">
                  {c.name ?? c.email ?? c.id}
                  {c.email && c.name && (
                    <span className="text-muted-foreground"> · {c.email}</span>
                  )}
                </span>
                {c.id === suggestedId && (
                  <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                    suggested
                  </span>
                )}
                {c.id === currentCustomerId && <Check className="h-3.5 w-3.5 text-primary" />}
              </button>
            ))
          )}
        </div>
        {currentCustomerId && (
          <button
            onClick={() => choose(null)}
            disabled={pending}
            className="flex w-full items-center gap-2 border-t border-border/60 px-3 py-2 text-[12px] text-rose-400 hover:bg-rose-500/5"
          >
            <Unlink className="h-3.5 w-3.5" /> Unlink Stripe customer
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
```

- [ ] **Step 2: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/analytics/clients/StripeCustomerPicker.tsx
git commit -m "feat(stripe): customer picker with auto-suggest"
```

---

### Task 8: Clients Page display — live pill + expanded billing section

**Files:**
- Modify: `src/components/analytics/clients/ClientsTable.tsx`

**Interfaces:**
- Consumes: `liveBilling` on `ClientAccountWithProject`; `StripeCustomerPicker`
- Produces: (UI only)

- [ ] **Step 1: Add live-status styles + money helper**

In `ClientsTable.tsx`, extend `BILLING_STYLE` with the live variants and add a cents formatter near the URL helpers:

```ts
const BILLING_STYLE: Record<string, { label: string; cls: string }> = {
  ACTIVE: { label: "Paying", cls: "bg-emerald-500/15 text-emerald-400 ring-emerald-500/25" },
  PAID: { label: "Paid", cls: "bg-sky-500/15 text-sky-400 ring-sky-500/25" },
  PENDING: { label: "Pending", cls: "bg-amber-500/15 text-amber-400 ring-amber-500/25" },
  CANCELED: { label: "Canceled", cls: "bg-rose-500/12 text-rose-400 ring-rose-500/20" },
  // Live Stripe-derived variants:
  PAYING: { label: "Paying", cls: "bg-emerald-500/15 text-emerald-400 ring-emerald-500/25" },
  PAST_DUE: { label: "Past due", cls: "bg-rose-500/15 text-rose-400 ring-rose-500/25" },
  LAPSED: { label: "Lapsed", cls: "bg-amber-500/15 text-amber-400 ring-amber-500/25" },
};

function fmtCents(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}
function fmtUnix(secs: number | null | undefined): string {
  if (secs == null) return "—";
  return new Date(secs * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
```

- [ ] **Step 2: Make the row pill prefer live status**

Find the row-level billing cell (around the `{c.billing ? <BillingPill status={c.billing} /> ...}` block near line 233). Replace so live status wins when present:

```tsx
{/* Billing */}
<td className="px-3 py-2.5 hidden md:table-cell">
  {c.liveBilling ? (
    <BillingPill status={c.liveBilling.status} />
  ) : c.billing ? (
    <BillingPill status={c.billing} />
  ) : (
    <span className="text-[12px] text-muted-foreground">—</span>
  )}
</td>
```

(Keep the existing surrounding `<td>` structure; only the inner conditional changes.)

- [ ] **Step 3: Add the expanded "Billing (Stripe)" section**

In the expanded-row multi-column flow (after the "Services & billing" block, before "Project"), add:

```tsx
{/* Billing (Stripe) */}
<div>
  <SectionLabel>Billing (Stripe)</SectionLabel>
  {c.liveBilling ? (
    <div className="flex flex-col gap-1.5 text-[12.5px]">
      <div className="flex items-center gap-2">
        <BillingPill status={c.liveBilling.status} />
        {c.stripeCustomerId && (
          <a
            href={`https://dashboard.stripe.com/customers/${c.stripeCustomerId}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            View in Stripe <ExternalLink className="h-3 w-3 opacity-60" />
          </a>
        )}
      </div>
      <DetailGroup
        title=""
        items={[
          { label: "MRR", value: c.liveBilling.mrrCents != null ? `${fmtCents(c.liveBilling.mrrCents)}/mo` : null },
          { label: "Last payment", value: c.liveBilling.lastPaymentAt ? `${fmtCents(c.liveBilling.lastPaymentCents)} · ${fmtUnix(c.liveBilling.lastPaymentAt)}` : null },
          { label: "Next invoice", value: fmtUnix(c.liveBilling.nextInvoiceAt) !== "—" ? fmtUnix(c.liveBilling.nextInvoiceAt) : null },
          { label: "Past due", value: c.liveBilling.pastDueCents > 0 ? fmtCents(c.liveBilling.pastDueCents) : null },
        ]}
      />
      <StripeCustomerPicker
        clientAccountId={c.id}
        currentCustomerId={c.stripeCustomerId}
        currentCustomerName={null}
      />
    </div>
  ) : (
    <div className="flex flex-col gap-1.5">
      <p className="text-[12px] text-muted-foreground">Not linked to Stripe.</p>
      <StripeCustomerPicker
        clientAccountId={c.id}
        currentCustomerId={c.stripeCustomerId}
        currentCustomerName={null}
      />
    </div>
  )}
</div>
```

Add the import at the top of the file:

```ts
import { StripeCustomerPicker } from "./StripeCustomerPicker";
```

> **Note on `DetailGroup title=""`:** confirm `DetailGroup` renders acceptably with an empty title (it's used elsewhere with a real title). If it renders a stray heading, inline the label/value rows manually using the same markup `DetailGroup` produces rather than passing an empty string. Read `DetailGroup`'s definition in this file before implementing.

- [ ] **Step 4: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 5: Manual verification (light + dark)**

Run: `npm run dev`, open `http://localhost:3000/analytics/clients`.
Expected:
- With `STRIPE_SECRET_KEY` set and a client linked: row pill shows live status; expand shows MRR / last payment / next invoice / past-due + "View in Stripe".
- Link a client via the picker (a "suggested" chip appears for email/name matches); pill updates after `router.refresh()`.
- Unlinked client: pill falls back to manual rollup; expanded section shows "Not linked to Stripe" + picker.
- Unset `STRIPE_SECRET_KEY`, reload: no errors; all pills fall back to manual; picker shows "No customers found".
- Verify both light and dark modes.

- [ ] **Step 6: Commit**

```bash
git add src/components/analytics/clients/ClientsTable.tsx
git commit -m "feat(stripe): live billing pill + expanded billing section on Clients Page"
```

---

## Self-Review

**Spec coverage:**
- §1 config gate → Task 1. `stripeCustomerId` column → Task 3. ✓
- §2 sync layer (`client`/`snapshot`/`derive`/`types`) → Tasks 1, 2, 4. ✓
- §3 mapping UI (actions + picker, hybrid suggest) → Tasks 5, 7. ✓
- §4 display (pill + expanded section, `liveBilling` wiring) → Tasks 6, 8. ✓
- §5 error handling (silent fallback, never-throw snapshot) → Tasks 1, 4, 8 (fallback conditionals). ✓
- §5 webhook seam is documented-only (out of scope) — no task, correct. ✓

**Type consistency:** `LiveBillingDetail`/`LiveBillingStatus`/`StripeCustomerSnapshot`/`StripeSub`/`StripeInvoice` defined in Task 2's `types.ts`, consumed unchanged in Tasks 4/6/8. `deriveBillingStatus(snap, nowMs)` signature matches every call site. `StripeCustomerOption` defined in Task 5, consumed in Task 7. `getAccountSnapshot`/`normalizeStripeData` names consistent between Task 4 and Task 6. ✓

**Placeholder scan:** all code steps contain full code; no TBD/TODO. The one judgment call (`DetailGroup title=""`) carries an explicit fallback instruction. ✓

**Recency window** `RECENCY_WINDOW_DAYS = 35` defined once in `derive.ts`, referenced from tests. ✓
