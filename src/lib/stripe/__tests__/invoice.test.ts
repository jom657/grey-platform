import { validateInvoiceInput, sendStripeInvoice } from "../invoice";

test("validate rejects empty line items", () => {
  expect(validateInvoiceInput([], 7)).toMatch(/at least one/i);
});

test("validate rejects non-positive amount", () => {
  expect(validateInvoiceInput([{ description: "x", amountCents: 0 }], 7)).toMatch(/amount/i);
});

test("validate rejects blank description", () => {
  expect(validateInvoiceInput([{ description: "  ", amountCents: 100 }], 7)).toMatch(/description/i);
});

test("validate rejects bad due window", () => {
  expect(validateInvoiceInput([{ description: "x", amountCents: 100 }], 0)).toMatch(/due/i);
});

test("validate passes a good payload", () => {
  expect(validateInvoiceInput([{ description: "SEO — July", amountCents: 150000 }], 7)).toBeNull();
});

test("sendStripeInvoice creates items, invoice, finalizes and sends", async () => {
  const calls: string[] = [];
  const create = jest.fn(async () => { calls.push("create"); return { id: "in_1" }; });
  const stripe = {
    invoiceItems: { create: jest.fn(async () => { calls.push("item"); return {}; }) },
    invoices: {
      create,
      finalizeInvoice: jest.fn(async () => { calls.push("finalize"); return { id: "in_1", hosted_invoice_url: "https://pay/1" }; }),
      sendInvoice: jest.fn(async () => { calls.push("send"); return { id: "in_1", hosted_invoice_url: "https://pay/1" }; }),
    },
  } as never;

  const out = await sendStripeInvoice({
    stripe,
    customerId: "cus_1",
    lineItems: [{ description: "SEO", amountCents: 150000 }],
    daysUntilDue: 7,
    memo: "Thanks",
    idempotencyKey: "key-1",
  });

  expect(out).toEqual({ invoiceId: "in_1", hostedInvoiceUrl: "https://pay/1" });
  expect(calls).toEqual(["item", "create", "finalize", "send"]);
  // invoice created as send_invoice with the due window + idempotency key
  const createCall = (create as jest.Mock).mock.calls[0];
  expect(createCall[0]).toMatchObject({
    customer: "cus_1",
    collection_method: "send_invoice",
    days_until_due: 7,
  });
  expect(createCall[1]).toMatchObject({ idempotencyKey: "key-1" });
});
