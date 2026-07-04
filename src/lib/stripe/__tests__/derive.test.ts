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
