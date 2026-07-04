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
