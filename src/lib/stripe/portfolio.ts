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
    // MRR books every live plan's recurring revenue (even if currently overdue).
    if (d.mrrCents != null) totalMrrCents += d.mrrCents;
    // "Paying" is by status (in good standing) so it matches the Stripe-accounts
    // table's Paying tab exactly — a past-due account counts as delinquent, not paying.
    if (d.status === "PAYING") activeSubscriptions += 1;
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
