/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    emailReply: { findUnique: jest.fn(), updateMany: jest.fn() },
    task: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
jest.mock("@/lib/email-replies/queue", () => ({ enqueueDraft: jest.fn() }));
jest.mock("@/lib/email-replies/gmail", () => ({
  ...jest.requireActual("@/lib/email-replies/gmail"),
  readThread: jest.fn(),
  sendGmailReply: jest.fn(),
  houseInboxAddress: jest.fn(async () => "info@magnet.test"),
}));

import prisma from "@/lib/prisma";
import { requestDraft } from "@/lib/email-replies/draft";
import { sendGmailReply } from "@/lib/email-replies/gmail";
import { sendEmailReply } from "@/lib/email-replies/send";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => {
  jest.clearAllMocks();
  db.task.findUnique.mockResolvedValue({
    sourceThreadId: "th1",
    project: { agency: { kind: "WHITE_LABEL" } },
  });
});

it("sendEmailReply refuses a white-label task and sends nothing", async () => {
  db.emailReply.findUnique.mockResolvedValue({ id: "r1", taskId: "t1", status: "READY" });
  const r = await sendEmailReply("r1", { to: ["a@b.com"], cc: [], subject: "s", body: "b" }, "u1");
  expect(r.ok).toBe(false);
  expect(sendGmailReply).not.toHaveBeenCalled();
  expect(db.emailReply.updateMany).not.toHaveBeenCalled();
});

it("requestDraft refuses a white-label task", async () => {
  await expect(requestDraft("t1", {})).rejects.toThrow("White label");
});
