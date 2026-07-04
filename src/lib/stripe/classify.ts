import type { StripeCustomerSnapshot } from "./types";

// The three billing shapes a customer can take, derived from Stripe data.
// - subscription:     has an active/trialing Subscription (auto-billed).
// - recurring_invoice: no subscription, but >= 2 paid invoices (paying on a
//                      cadence via manual invoices — inferred from history).
// - one_time:         no subscription, exactly one paid invoice (project fee).
// - none:             no subscription and no paid invoice (lapsed / never paid).
export type BillingType =
  | "subscription"
  | "recurring_invoice"
  | "one_time"
  | "none";

export type BillingClassification = {
  type: BillingType;
  /** Paid-invoice timestamps (unix seconds), ascending. */
  paymentDates: number[];
  paymentCount: number;
  /** Median paid-invoice amount in cents (the "typical" charge). */
  typicalAmountCents: number | null;
  /** Median gap in days between consecutive payments (recurring only). */
  cadenceDays: number | null;
};

const ACTIVE_SUB = new Set(["active", "trialing"]);

function median(sorted: number[]): number {
  return sorted[Math.floor(sorted.length / 2)];
}

/** Pure: classify a customer's billing shape from their snapshot. Unit-tested. */
export function classifyBilling(
  snap: StripeCustomerSnapshot
): BillingClassification {
  const paid = snap.invoices
    .filter((i) => i.paid || i.status === "paid")
    .map((i) => ({ at: i.created, amt: i.amountPaidCents || i.amountDueCents }))
    .sort((a, b) => a.at - b.at);

  const paymentDates = paid.map((p) => p.at);
  const paymentCount = paid.length;
  const hasActiveSub = snap.subscriptions.some((s) => ACTIVE_SUB.has(s.status));

  let type: BillingType;
  if (hasActiveSub) type = "subscription";
  else if (paymentCount >= 2) type = "recurring_invoice";
  else if (paymentCount === 1) type = "one_time";
  else type = "none";

  const typicalAmountCents = paid.length
    ? median([...paid.map((p) => p.amt)].sort((a, b) => a - b))
    : null;

  let cadenceDays: number | null = null;
  if (paymentDates.length >= 2) {
    const gaps: number[] = [];
    for (let i = 1; i < paymentDates.length; i++) {
      gaps.push((paymentDates[i] - paymentDates[i - 1]) / 86_400);
    }
    cadenceDays = Math.round(median(gaps.sort((a, b) => a - b)));
  }

  return { type, paymentDates, paymentCount, typicalAmountCents, cadenceDays };
}
