/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    task: { findUnique: jest.fn(), findMany: jest.fn() },
    emailReply: { findUnique: jest.fn(), findMany: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
  },
}));
jest.mock("@/lib/email-replies/gmail", () => ({
  ...jest.requireActual("@/lib/email-replies/gmail"),
  readThread: jest.fn(),
}));
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
jest.mock("@/lib/clients/brain-context", () => ({ buildClientContext: jest.fn(async () => "Plumber in Tampa") }));
jest.mock("@/lib/email-replies/queue", () => ({ enqueueDraft: jest.fn() }));
jest.mock("@/lib/platform/agency-brand", () => ({ getAgencyBrand: jest.fn(async () => ({ name: "Acme Agency", logoUrl: null })) }));

import prisma from "@/lib/prisma";
import { readThread, type ThreadMessage } from "@/lib/email-replies/gmail";
import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { enqueueDraft } from "@/lib/email-replies/queue";
import { requestDraft, runDraft } from "@/lib/email-replies/draft";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>> & { $transaction: jest.Mock };
const sidecar = runSidecarPrompt as jest.Mock;
const thread = readThread as jest.Mock;

const TASK = {
  id: "t1",
  title: "Update hero image",
  description: "Client asks for a new hero image.\n\n> Can you swap the hero photo?",
  sourceThreadId: "th1",
  sourceFromEmail: "bob@acme.com",
  sourceKind: "email",
  projectId: "p1",
  project: { clientAccountId: "ca1", clientAccount: { businessName: "Acme Plumbing" }, agencyId: "agency_magnet" },
  comments: [{ content: "📧 Follow-up email from bob@acme.com\n\nAlso the footer phone.", createdAt: new Date("2026-10-02") }],
};
const clientMsg: ThreadMessage = {
  id: "m1",
  rfcMessageId: "<m1@acme>",
  from: "Bob Smith <bob@acme.com>",
  fromEmail: "bob@acme.com",
  to: ["info@magnetmarketingseo.com", "ann@acme.com"],
  cc: [],
  subject: "Hero image",
  date: new Date("2026-10-01T10:00:00Z"),
  text: "Can you swap the hero photo?",
};

beforeEach(() => {
  jest.clearAllMocks();
  process.env.GMAIL_USER_EMAIL = "info@magnetmarketingseo.com";
  // No built-in own address any more (E2 review): the agency domain comes from the env here.
  process.env.AGENCY_EMAIL_DOMAINS = "magnetmarketingseo.com";
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma));
  db.task.findUnique.mockResolvedValue(TASK);
  db.task.findMany.mockResolvedValue([
    { title: "Rewrite About page", completedAt: null, column: { name: "In Progress" } },
    { title: "Speed fix", completedAt: new Date(), column: { name: "Done" } },
  ]);
  db.emailReply.findMany.mockResolvedValue([]);
  db.emailReply.findUnique.mockResolvedValue({ id: "r1", taskId: "t1", status: "DRAFTING", note: null, createdAt: new Date() });
  db.emailReply.updateMany.mockResolvedValue({ count: 1 });
  db.emailReply.create.mockResolvedValue({ id: "r2" });
  thread.mockResolvedValue({ ok: true, messages: [clientMsg] });
  sidecar.mockResolvedValue('{"subject":"","body":"Hi Bob, we are on it.","flags":["no date promised"]}');
});

it("requestDraft supersedes the active draft and enqueues a new one", async () => {
  const out = await requestDraft("t1", { note: "shorter", userId: "u1" });
  expect(db.emailReply.updateMany).toHaveBeenCalledWith({
    where: { taskId: "t1", status: { in: ["DRAFTING", "READY"] } },
    data: { status: "SUPERSEDED" },
  });
  expect(db.emailReply.create).toHaveBeenCalledWith({
    data: { taskId: "t1", threadId: "th1", status: "DRAFTING", note: "shorter", createdById: "u1" },
    select: { id: true },
  });
  expect(enqueueDraft).toHaveBeenCalledWith("r2");
  expect(out).toEqual({ replyId: "r2" });
});

it("requestDraft refuses a task without a Gmail thread", async () => {
  db.task.findUnique.mockResolvedValueOnce({ ...TASK, sourceThreadId: null });
  await expect(requestDraft("t1", {})).rejects.toThrow(/not an email task/i);
});

it("runDraft stores READY with recipients from replyAllRecipients and the client's subject", async () => {
  await runDraft("r1");
  const prompt = sidecar.mock.calls[0][0].prompt as string;
  expect(prompt).toContain("Can you swap the hero photo?");
  expect(prompt).toContain("Rewrite About page");
  expect(sidecar.mock.calls[0][0]).toMatchObject({ runId: "email-reply-r1", skillName: "email-reply" });
  expect(db.emailReply.updateMany).toHaveBeenLastCalledWith({
    where: { id: "r1", status: "DRAFTING" },
    data: expect.objectContaining({
      status: "READY",
      to: ["bob@acme.com"],
      cc: ["ann@acme.com"],
      subject: "Re: Hero image",
      body: "Hi Bob, we are on it.",
      flags: ["no date promised"],
      inReplyToMessageId: "<m1@acme>",
      error: null,
    }),
  });
});

it("runDraft marks FAILED when the sidecar throws", async () => {
  sidecar.mockRejectedValueOnce(new Error("usage limit reached"));
  await runDraft("r1");
  const data = db.emailReply.updateMany.mock.calls.at(-1)![0].data;
  expect(data.status).toBe("FAILED");
  expect(data.error).toMatch(/^Couldn't draft yet, try again/);
  expect(data.error).toContain("usage limit reached");
});

it("drafts from the task description without read scope", async () => {
  thread.mockResolvedValueOnce({ ok: false, reason: "no_scope" });
  await runDraft("r1");
  const prompt = sidecar.mock.calls[0][0].prompt as string;
  expect(prompt).toContain("Client asks for a new hero image.");
  expect(prompt).toContain("Also the footer phone.");
  expect(db.emailReply.updateMany.mock.calls.at(-1)![0].data).toMatchObject({
    status: "READY",
    to: ["bob@acme.com"],
    cc: [],
    subject: "Re: Update hero image",
    inReplyToMessageId: null,
  });
});

it("runDraft does nothing when the row was discarded meanwhile", async () => {
  db.emailReply.findUnique.mockResolvedValueOnce({ id: "r1", taskId: "t1", status: "DISCARDED", note: null });
  await runDraft("r1");
  expect(sidecar).not.toHaveBeenCalled();
  expect(db.emailReply.updateMany).not.toHaveBeenCalled();
});
