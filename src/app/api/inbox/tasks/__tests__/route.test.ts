/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn() },
    task: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    comment: { create: jest.fn() },
    taskLink: { createMany: jest.fn() },
    subtask: { createMany: jest.fn() },
  },
}));
jest.mock("@/lib/email-tasks/auth", () => ({ checkInboxApiToken: () => ({ ok: true }) }));
jest.mock("@/lib/client-tickets/ensure-subproject", () => ({
  ensureClientRequestsSubproject: jest.fn(async () => ({ subprojectId: "s1", newColumnId: "c1" })),
}));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));
jest.mock("@/lib/notifications/discord-formatters", () => ({ buildEmailTaskEmbed: jest.fn(() => ({})) }));
jest.mock("@/lib/email-replies/draft", () => ({ requestDraft: jest.fn(async () => ({ replyId: "r1" })) }));

import prisma from "@/lib/prisma";
import { requestDraft } from "@/lib/email-replies/draft";
import { POST } from "../route";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const draft = requestDraft as jest.Mock;

const body = (over: Record<string, unknown> = {}) => ({
  projectId: "p1",
  title: "Update hero image",
  description: "Client wants a new hero.",
  requestCategory: "CONTENT",
  priority: "MEDIUM",
  sourceThreadId: "th1",
  sourceMessageId: "m1",
  sourceFromEmail: "bob@acme.com",
  sourceUrl: "https://mail.google.com/mail/u/0/#inbox/th1",
  ...over,
});
const req = (b: object) =>
  new Request("http://localhost/api/inbox/tasks", { method: "POST", body: JSON.stringify(b), headers: { "content-type": "application/json" } });

beforeEach(() => {
  jest.clearAllMocks();
  db.project.findUnique.mockResolvedValue({ id: "p1", ownerId: "o1" });
  db.task.findUnique.mockResolvedValue(null);
  db.task.findFirst.mockResolvedValue(null);
  db.task.create.mockResolvedValue({ id: "t1", createdAt: new Date(), project: { name: "Acme" } });
});

it("drafts a fresh email task", async () => {
  const res = await POST(req(body()));
  expect(res.status).toBe(201);
  expect(db.task.create.mock.calls[0][0].data.sourceKind).toBe("email");
  expect(draft).toHaveBeenCalledWith("t1", {});
});

it("does not draft meeting-notes tasks", async () => {
  await POST(req(body({ notifyChannel: "meeting-notes" })));
  expect(db.task.create.mock.calls[0][0].data.sourceKind).toBe("meeting-notes");
  expect(draft).not.toHaveBeenCalled();
});

it("drafts again on a follow-up email", async () => {
  db.task.findUnique.mockResolvedValue({ id: "t9", projectId: "p1", sourceMessageId: "m1", sourceKind: "email" });
  const res = await POST(req(body({ sourceMessageId: "m2" })));
  expect(res.status).toBe(200);
  expect(db.comment.create).toHaveBeenCalled();
  expect(draft).toHaveBeenCalledWith("t9", {});
});

it("does not draft a follow-up on a meeting-notes task", async () => {
  db.task.findUnique.mockResolvedValue({ id: "t9", projectId: "p1", sourceMessageId: "m1", sourceKind: "meeting-notes" });
  await POST(req(body({ sourceMessageId: "m2" })));
  expect(draft).not.toHaveBeenCalled();
});

it("does not draft on a redelivered message", async () => {
  db.task.findUnique.mockResolvedValue({ id: "t9", projectId: "p1", sourceMessageId: "m1", sourceKind: "email" });
  await POST(req(body()));
  expect(draft).not.toHaveBeenCalled();
});

it("still returns 201 when requestDraft throws", async () => {
  draft.mockRejectedValueOnce(new Error("redis down"));
  const res = await POST(req(body()));
  expect(res.status).toBe(201);
});
