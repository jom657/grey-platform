"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getStripe, isStripeConfigured } from "@/lib/stripe/client";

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
