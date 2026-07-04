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

export function monthlyEquivalentCents(sub: StripeSub): number {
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
    const isOpen =
      inv.status === "open" ||
      (!inv.paid && inv.status !== "void" && inv.status !== "draft");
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
