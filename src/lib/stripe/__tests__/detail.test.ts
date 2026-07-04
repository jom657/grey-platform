import { mapClientBillingDetail } from "../detail";
import type Stripe from "stripe";

test("maps subscriptions and invoices to view lines", () => {
  const subs = [
    {
      status: "active",
      items: {
        data: [
          {
            price: { unit_amount: 200000, recurring: { interval: "month", interval_count: 1 } },
            quantity: 1,
            current_period_end: 1_800_000_000,
          },
        ],
      },
    },
  ] as unknown as Stripe.Subscription[];
  const invoices = [
    { id: "in_1", number: "A-1", status: "paid", amount_due: 200000, amount_paid: 200000, created: 1_700_000_000, hosted_invoice_url: "https://pay/1" },
    { id: "in_2", number: null, status: "open", amount_due: 50000, amount_paid: 0, created: 1_700_100_000, hosted_invoice_url: null },
  ] as unknown as Stripe.Invoice[];

  const out = mapClientBillingDetail(subs, invoices, true);

  expect(out.delinquent).toBe(true);
  expect(out.subscriptions[0].mrrCents).toBe(200000);
  expect(out.subscriptions[0].currentPeriodEnd).toBe(1_800_000_000);
  expect(out.invoices).toHaveLength(2);
  // Sorted newest-first: in_2 (created later) comes before in_1.
  expect(out.invoices[0].id).toBe("in_2");
  expect(out.invoices[1]).toMatchObject({
    id: "in_1",
    number: "A-1",
    status: "paid",
    amountDueCents: 200000,
    hostedInvoiceUrl: "https://pay/1",
  });
});
