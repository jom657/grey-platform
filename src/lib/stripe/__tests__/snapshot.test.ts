import { normalizeStripeData } from "../snapshot";

test("normalizes subs + invoices + delinquent flag, keyed by customer", () => {
  const subs = [
    {
      customer: "cus_A",
      status: "active",
      items: {
        data: [
          {
            price: { unit_amount: 259700, recurring: { interval: "month", interval_count: 1 } },
            quantity: 1,
          },
        ],
      },
      current_period_end: 1_800_000_000,
    },
  ];
  const invoices = [
    {
      customer: "cus_B",
      status: "paid",
      paid: true,
      amount_due: 20000,
      amount_paid: 20000,
      created: 1_790_000_000,
      due_date: null,
    },
  ];
  const customers = [
    { id: "cus_A", delinquent: false },
    { id: "cus_B", delinquent: false },
  ];

  const map = normalizeStripeData(subs as never, invoices as never, customers as never);

  expect(map.get("cus_A")!.subscriptions[0]).toMatchObject({
    status: "active",
    intervalCents: 259700,
    interval: "month",
    intervalCount: 1,
    currentPeriodEnd: 1_800_000_000,
  });
  expect(map.get("cus_B")!.invoices[0]).toMatchObject({
    status: "paid",
    paid: true,
    amountDueCents: 20000,
    amountPaidCents: 20000,
  });
});

test("sums multiple subscription items into intervalCents", () => {
  const subs = [
    {
      customer: "cus_A",
      status: "active",
      items: {
        data: [
          { price: { unit_amount: 10000, recurring: { interval: "month", interval_count: 1 } }, quantity: 2 },
          { price: { unit_amount: 5000, recurring: { interval: "month", interval_count: 1 } }, quantity: 1 },
        ],
      },
      current_period_end: null,
    },
  ];
  const map = normalizeStripeData(
    subs as never,
    [] as never,
    [{ id: "cus_A", delinquent: false }] as never
  );
  expect(map.get("cus_A")!.subscriptions[0].intervalCents).toBe(25000); // 10000*2 + 5000
});
