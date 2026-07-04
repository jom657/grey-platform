import { classifyBilling } from "../classify";
import type { StripeCustomerSnapshot, StripeInvoice, StripeSub } from "../types";

const DAY = 86_400;

const sub = (status: string): StripeSub => ({
  status,
  intervalCents: 39700,
  interval: "month",
  intervalCount: 1,
  currentPeriodEnd: null,
});

const inv = (created: number, amt: number, paid = true): StripeInvoice => ({
  status: paid ? "paid" : "open",
  paid,
  amountDueCents: amt,
  amountPaidCents: paid ? amt : 0,
  created,
  dueDate: null,
});

const snap = (p: Partial<StripeCustomerSnapshot>): StripeCustomerSnapshot => ({
  customerId: "cus_1",
  delinquent: false,
  subscriptions: [],
  invoices: [],
  ...p,
});

test("active subscription => subscription (even with paid invoices)", () => {
  const c = classifyBilling(
    snap({ subscriptions: [sub("active")], invoices: [inv(1000, 39700)] })
  );
  expect(c.type).toBe("subscription");
  expect(c.paymentCount).toBe(1);
});

test("two+ paid invoices, no sub => recurring_invoice with cadence", () => {
  const c = classifyBilling(
    snap({
      invoices: [
        inv(0, 40000),
        inv(30 * DAY, 40000),
        inv(60 * DAY, 40000),
      ],
    })
  );
  expect(c.type).toBe("recurring_invoice");
  expect(c.paymentCount).toBe(3);
  expect(c.typicalAmountCents).toBe(40000);
  expect(c.cadenceDays).toBe(30);
});

test("single paid invoice => one_time", () => {
  const c = classifyBilling(snap({ invoices: [inv(0, 99700)] }));
  expect(c.type).toBe("one_time");
  expect(c.typicalAmountCents).toBe(99700);
  expect(c.cadenceDays).toBeNull();
});

test("canceled sub + no paid invoices => none", () => {
  const c = classifyBilling(
    snap({ subscriptions: [sub("canceled")], invoices: [inv(0, 5000, false)] })
  );
  expect(c.type).toBe("none");
  expect(c.paymentCount).toBe(0);
});
