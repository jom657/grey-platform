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
  expect(out.totalMrrCents).toBe(170000); // every live plan's MRR, incl. the past-due one
  expect(out.arrCents).toBe(170000 * 12);
  expect(out.activeSubscriptions).toBe(2); // PAYING rows (past-due excluded)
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
