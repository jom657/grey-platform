import type Stripe from "stripe";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

export type InvoiceLineInput = { description: string; amountCents: number };
export type SendInvoiceOpts = { daysUntilDue?: number; memo?: string };

/** Pure input validation. Returns an error message, or null when valid. */
export function validateInvoiceInput(
  lineItems: InvoiceLineInput[],
  daysUntilDue: number
): string | null {
  if (!lineItems.length) return "Add at least one line item.";
  for (const li of lineItems) {
    if (!li.description.trim()) return "Every line item needs a description.";
    if (!Number.isFinite(li.amountCents) || li.amountCents <= 0)
      return "Every line item needs a positive amount.";
  }
  if (!Number.isInteger(daysUntilDue) || daysUntilDue < 1)
    return "Due window must be at least 1 day.";
  return null;
}

/** The one Stripe write: items → invoice(send_invoice) → finalize → send. */
export async function sendStripeInvoice(params: {
  stripe: Stripe;
  customerId: string;
  lineItems: InvoiceLineInput[];
  daysUntilDue: number;
  memo?: string;
  idempotencyKey: string;
}): Promise<{ invoiceId: string; hostedInvoiceUrl: string | null }> {
  assertOutboundAllowed("billing", params.customerId);
  const { stripe, customerId, lineItems, daysUntilDue, memo, idempotencyKey } = params;

  for (const li of lineItems) {
    await stripe.invoiceItems.create({
      customer: customerId,
      amount: li.amountCents,
      currency: "usd",
      description: li.description.trim(),
    });
  }

  const invoice = await stripe.invoices.create(
    {
      customer: customerId,
      collection_method: "send_invoice",
      days_until_due: daysUntilDue,
      description: memo?.trim() || undefined,
      auto_advance: false,
    },
    { idempotencyKey }
  );

  const invoiceId = invoice.id!;
  await stripe.invoices.finalizeInvoice(invoiceId);
  const sent = await stripe.invoices.sendInvoice(invoiceId);

  return {
    invoiceId,
    hostedInvoiceUrl:
      (sent as unknown as { hosted_invoice_url?: string | null }).hosted_invoice_url ?? null,
  };
}
