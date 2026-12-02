/**
 * @jest-environment node
 */
jest.mock("@/lib/gmail", () => ({
  sendEmailViaGmail: jest.fn(async () => ({ success: true, messageId: "m1" })),
}));
jest.mock("@/lib/agencies/recipients", () => ({
  findWhiteLabelRecipients: jest.fn(),
}));
// Sender choice has its own tests (platform/__tests__/sender.test.ts); here it is the house agency sender.
const houseSenderStub = { auth: {}, fromEmail: "house@x.test", fromName: "House" };
jest.mock("@/lib/platform/sender", () => ({
  pickSenderKind: jest.fn(async () => "house"),
  houseAgencySender: jest.fn(async () => houseSenderStub),
  platformSender: jest.fn(async () => null),
}));

import { sendEmail } from "@/lib/email";
import { sendEmailViaGmail } from "@/lib/gmail";
import { findWhiteLabelRecipients } from "@/lib/agencies/recipients";

const gmail = sendEmailViaGmail as jest.Mock;
const lookup = findWhiteLabelRecipients as jest.Mock;
const el = null as unknown as React.ReactElement;

function mockRecipients(emails: string[]) {
  lookup.mockResolvedValue(new Set(emails));
}

beforeEach(() => jest.clearAllMocks());

it("skips the send when every recipient belongs to a white-label client", async () => {
  mockRecipients(["client@x.com"]);
  const r = await sendEmail({ to: "CLIENT@x.com", subject: "s", react: el });
  expect(gmail).not.toHaveBeenCalled();
  expect(r).toMatchObject({ success: false, blocked: true });
});

it("removes only the blocked address from a mixed send", async () => {
  mockRecipients(["client@x.com"]);
  await sendEmail({ to: ["team@y.com"], cc: ["client@x.com"], subject: "s", react: el });
  expect(gmail.mock.calls[0][0].to).toEqual(["team@y.com"]);
  expect(gmail.mock.calls[0][0].cc).toEqual([]);
});

it("doesn't promote a CC to the only recipient when every To is blocked", async () => {
  mockRecipients(["client@x.com"]);
  const r = await sendEmail({ to: "client@x.com", cc: ["team@y.com"], subject: "s", react: el });
  expect(gmail).not.toHaveBeenCalled();
  expect(r.blocked).toBe(true);
});

it("sends nothing when the recipient lookup fails", async () => {
  lookup.mockRejectedValue(new Error("db down"));
  const r = await sendEmail({ to: "someone@x.com", subject: "s", react: el });
  expect(gmail).not.toHaveBeenCalled();
  expect(r.success).toBe(false);
});

it("leaves a normal send unchanged", async () => {
  mockRecipients([]);
  const r = await sendEmail({ to: "team@y.com", cc: ["a@y.com"], subject: "s", react: el, fromName: "N" });
  expect(gmail.mock.calls[0][0]).toMatchObject({ to: "team@y.com", cc: ["a@y.com"], fromName: "N", sender: houseSenderStub });
  expect(r).toEqual({ success: true, id: "m1", error: undefined });
});
