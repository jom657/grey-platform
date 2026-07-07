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

// Recurring-invoice thresholds. A repeating manual-invoice client should look
// like a subscription would: near-equal amounts on a sane, steady cadence.
const AMOUNT_RATIO_MAX = 1.25; // largest / smallest paid amount within 25%
const CADENCE_MIN_DAYS = 5; // ~weekly floor
const CADENCE_MAX_DAYS = 75; // ~2.5-month ceiling
const GAP_RATIO_MAX = 2.5; // spacing consistency (widest gap / narrowest)

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function gapsInDays(dates: number[]): number[] {
  const gaps: number[] = [];
  for (let i = 1; i < dates.length; i++) {
    gaps.push((dates[i] - dates[i - 1]) / 86_400);
  }
  return gaps;
}

/** Pure: does this payment history look like a genuine recurring invoice
 *  cadence (vs. a couple of unrelated project invoices)? Requires >= 2 paid
 *  invoices with near-equal amounts on a sane, steady interval. */
export function looksRecurring(amounts: number[], dates: number[]): boolean {
  if (amounts.length < 2) return false;

  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  if (min <= 0 || max / min > AMOUNT_RATIO_MAX) return false;

  const gaps = gapsInDays(dates);
  const med = median(gaps);
  if (med < CADENCE_MIN_DAYS || med > CADENCE_MAX_DAYS) return false;

  if (gaps.length >= 2) {
    const gMin = Math.min(...gaps);
    const gMax = Math.max(...gaps);
    if (gMin <= 0 || gMax / gMin > GAP_RATIO_MAX) return false;
  }
  return true;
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
  const paidAmounts = paid.map((p) => p.amt);
  const paymentCount = paid.length;
  const hasActiveSub = snap.subscriptions.some((s) => ACTIVE_SUB.has(s.status));

  let type: BillingType;
  if (hasActiveSub) {
    type = "subscription";
  } else if (looksRecurring(paidAmounts, paymentDates)) {
    type = "recurring_invoice";
  } else if (paymentCount >= 1) {
    // Has paid, but not a recurring cadence — one-off(s) / project fees.
    type = "one_time";
  } else {
    type = "none";
  }

  const typicalAmountCents = paidAmounts.length ? median(paidAmounts) : null;
  const cadenceDays =
    paymentDates.length >= 2 ? Math.round(median(gapsInDays(paymentDates))) : null;

  return { type, paymentDates, paymentCount, typicalAmountCents, cadenceDays };
}
