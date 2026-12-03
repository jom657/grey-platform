"use server";

import { createHash } from "crypto";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { assertOutboundAllowed } from "@/lib/platform/outbound";
import { requireAdmin, requireAdminOrManager } from "@/lib/agents/auth";
import { getStripe, isStripeConfigured } from "@/lib/stripe/client";
import { getAccountSnapshot } from "@/lib/stripe/snapshot";
import { deriveBillingStatus } from "@/lib/stripe/derive";
import { classifyBilling, type BillingType } from "@/lib/stripe/classify";
import type { LiveBillingStatus } from "@/lib/stripe/types";
import { aggregatePortfolio, type BillingPortfolio } from "@/lib/stripe/portfolio";
import {
  mapClientBillingDetail,
  type ClientBillingDetail,
} from "@/lib/stripe/detail";
import {
  validateInvoiceInput,
  sendStripeInvoice,
  type InvoiceLineInput,
  type SendInvoiceOpts,
} from "@/lib/stripe/invoice";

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
      return n.length > 0 && (n.includes(biz) || biz.includes(n));
    });
    if (byName) return byName;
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

/** Reverse of setClientStripeCustomer: from the billing page, attach a Stripe
 *  customer to a chosen client. Clears the customer from any other client first
 *  so the link stays 1:1. ADMIN only. */
export async function linkStripeCustomerToClient(
  clientAccountId: string,
  stripeCustomerId: string
): Promise<void> {
  await requireAdmin();
  await prisma.$transaction([
    prisma.clientAccount.updateMany({
      where: { stripeCustomerId, NOT: { id: clientAccountId } },
      data: { stripeCustomerId: null },
    }),
    prisma.clientAccount.update({
      where: { id: clientAccountId },
      data: { stripeCustomerId },
    }),
  ]);
  revalidatePath("/analytics/billing");
  revalidatePath("/analytics/clients");
}

/** Detach a Stripe customer from whatever client it's linked to (billing page).
 *  ADMIN only. */
export async function unlinkStripeCustomer(stripeCustomerId: string): Promise<void> {
  await requireAdmin();
  await prisma.clientAccount.updateMany({
    where: { stripeCustomerId },
    data: { stripeCustomerId: null },
  });
  revalidatePath("/analytics/billing");
  revalidatePath("/analytics/clients");
}

/** Portfolio billing KPIs across all Stripe-linked clients. ADMIN only. */
export async function getBillingPortfolio(): Promise<BillingPortfolio> {
  await requireAdmin();
  const snapshot = await getAccountSnapshot();
  const now = Date.now();
  const details = [...snapshot.values()].map((snap) => deriveBillingStatus(snap, now));
  return aggregatePortfolio(details);
}

export type StripeAccountRow = {
  customerId: string;
  name: string | null;
  email: string | null;
  status: LiveBillingStatus;
  mrrCents: number | null;
  pastDueCents: number;
  lastPaymentAt: number | null;
  nextInvoiceAt: number | null;
  linkedClient: { id: string; businessName: string } | null;
  // Billing-shape classification (subscription / recurring invoice / one-time).
  billingType: BillingType;
  paymentDates: number[];
  paymentCount: number;
  typicalAmountCents: number | null;
  cadenceDays: number | null;
};

/** Every Stripe customer account-wide (not just client-linked), with derived
 *  live billing + which client (if any) it's pinned to. This is the Stripe-side
 *  roster — surfaces active customers that aren't linked to any client yet.
 *  ADMIN only. */
export async function listStripeAccounts(): Promise<StripeAccountRow[]> {
  await requireAdmin();
  const stripe = getStripe();
  if (!stripe) return [];

  const [snapshot, customers, linked] = await Promise.all([
    getAccountSnapshot(),
    listStripeCustomers(),
    prisma.clientAccount.findMany({
      where: { stripeCustomerId: { not: null } },
      select: { id: true, businessName: true, stripeCustomerId: true },
    }),
  ]);

  const now = Date.now();
  const custById = new Map(customers.map((c) => [c.id, c]));
  const linkByCustomer = new Map(
    linked.map((a) => [
      a.stripeCustomerId as string,
      { id: a.id, businessName: a.businessName },
    ])
  );

  const rows: StripeAccountRow[] = [];
  for (const [customerId, snap] of snapshot) {
    const d = deriveBillingStatus(snap, now);
    const cls = classifyBilling(snap);
    const cust = custById.get(customerId);
    rows.push({
      customerId,
      name: cust?.name ?? null,
      email: cust?.email ?? null,
      status: d.status,
      mrrCents: d.mrrCents,
      pastDueCents: d.pastDueCents,
      lastPaymentAt: d.lastPaymentAt,
      nextInvoiceAt: d.nextInvoiceAt,
      linkedClient: linkByCustomer.get(customerId) ?? null,
      billingType: cls.type,
      paymentDates: cls.paymentDates,
      paymentCount: cls.paymentCount,
      typicalAmountCents: cls.typicalAmountCents,
      cadenceDays: cls.cadenceDays,
    });
  }
  return rows;
}

export type ClientBillingView = {
  account: {
    id: string;
    businessName: string;
    contactEmail: string | null;
    stripeCustomerId: string | null;
  };
  detail: ClientBillingDetail | null;
};

/** Full billing detail for one client (on-demand per-customer fetch). ADMIN only. */
export async function getClientBillingDetail(
  clientAccountId: string
): Promise<ClientBillingView | null> {
  await requireAdmin();
  const account = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { id: true, businessName: true, contactEmail: true, stripeCustomerId: true },
  });
  if (!account) return null;

  const stripe = getStripe();
  if (!stripe || !account.stripeCustomerId) {
    return { account, detail: null };
  }

  const customerId = account.stripeCustomerId;
  const [subs, invoices, customer] = await Promise.all([
    stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 }),
    stripe.invoices.list({ customer: customerId, limit: 100 }),
    stripe.customers.retrieve(customerId),
  ]);
  const delinquent =
    !("deleted" in customer && customer.deleted) &&
    !!(customer as { delinquent?: boolean }).delinquent;

  return {
    account,
    detail: mapClientBillingDetail(subs.data, invoices.data, delinquent),
  };
}

export type SendInvoiceResult = {
  invoiceId: string;
  hostedInvoiceUrl: string | null;
  stripeCustomerId: string;
  createdCustomer: boolean;
};

/** Send a one-off invoice to a client. Creates + links the Stripe customer on
 *  first send (migration on-ramp). ADMIN only. */
export async function sendClientInvoice(
  clientAccountId: string,
  lineItems: InvoiceLineInput[],
  opts: SendInvoiceOpts = {}
): Promise<SendInvoiceResult> {
  await requireAdmin();
  // Before the customer is created: that is already a write to live Stripe.
  assertOutboundAllowed("billing", clientAccountId);

  const daysUntilDue = opts.daysUntilDue ?? 7;
  const invalid = validateInvoiceInput(lineItems, daysUntilDue);
  if (invalid) throw new Error(invalid);

  const stripe = getStripe();
  if (!stripe) throw new Error("Stripe is not configured.");

  const account = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { id: true, businessName: true, contactEmail: true, stripeCustomerId: true },
  });
  if (!account) throw new Error("Client not found.");

  // Resolve or create the Stripe customer, persisting the link on create.
  let customerId = account.stripeCustomerId;
  let createdCustomer = false;
  if (!customerId) {
    const customer = await stripe.customers.create({
      name: account.businessName,
      email: account.contactEmail ?? undefined,
      metadata: { clientAccountId: account.id },
    });
    customerId = customer.id;
    createdCustomer = true;
    await prisma.clientAccount.update({
      where: { id: account.id },
      data: { stripeCustomerId: customerId },
    });
  }

  // Deterministic key over content + a 30s bucket blocks accidental double-sends.
  const bucket = Math.floor(Date.now() / 30_000);
  const idempotencyKey = createHash("sha256")
    .update(`${account.id}:${bucket}:${JSON.stringify(lineItems)}:${daysUntilDue}`)
    .digest("hex")
    .slice(0, 40);

  const { invoiceId, hostedInvoiceUrl } = await sendStripeInvoice({
    stripe,
    customerId,
    lineItems,
    daysUntilDue,
    memo: opts.memo,
    idempotencyKey,
  });

  // New invoice must show immediately in the drill-down + clients list.
  await getAccountSnapshot(true);
  revalidatePath("/analytics/billing");
  revalidatePath("/analytics/clients");

  return { invoiceId, hostedInvoiceUrl, stripeCustomerId: customerId, createdCustomer };
}
