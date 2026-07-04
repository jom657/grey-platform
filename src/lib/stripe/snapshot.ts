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
    // SDK v22 relocated current_period_end from the subscription to its items.
    // Prefer the item value; fall back to the (legacy) top-level field.
    let itemPeriodEnd: number | null = null;
    for (const item of sub.items?.data ?? []) {
      const price = item.price;
      const qty = item.quantity ?? 1;
      intervalCents += (price?.unit_amount ?? 0) * qty;
      if (price?.recurring) {
        interval = price.recurring.interval as StripeInterval;
        intervalCount = price.recurring.interval_count ?? 1;
      }
      const cpe = (item as unknown as { current_period_end?: number }).current_period_end;
      if (cpe != null) itemPeriodEnd = cpe;
    }
    const normalized: StripeSub = {
      status: sub.status,
      intervalCents,
      interval,
      intervalCount,
      currentPeriodEnd:
        itemPeriodEnd ??
        (sub as unknown as { current_period_end?: number | null }).current_period_end ??
        null,
    };
    ensure(map, cid).subscriptions.push(normalized);
  }

  for (const inv of invoices) {
    const cid = customerIdOf(inv.customer as never);
    if (!cid) continue;
    // Stripe SDK v22 dropped the top-level `paid` boolean — derive it from
    // status (a paid invoice has status "paid"). Tests still pass `paid`
    // directly, so honor it when present.
    const rawPaid = (inv as unknown as { paid?: boolean }).paid;
    const status = inv.status ?? "draft";
    const normalized: StripeInvoice = {
      status,
      paid: rawPaid ?? status === "paid",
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
