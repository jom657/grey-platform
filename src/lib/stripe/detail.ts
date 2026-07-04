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
      mrrCents: monthlyEquivalentCents({
        status: sub.status,
        intervalCents,
        interval,
        intervalCount,
        currentPeriodEnd: periodEnd,
      }),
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
