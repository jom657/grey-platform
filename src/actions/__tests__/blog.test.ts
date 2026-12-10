jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "u1", role: "ADMIN" }) }));
jest.mock("@/lib/agents/security/crypto", () => ({ decryptKey: (s: string) => s, encryptKey: (s: string) => s }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findFirst: jest.fn().mockResolvedValue({ id: "c1" }), findMany: jest.fn() },
    automationClient: { findMany: jest.fn() },
    blogPost: { findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    blogTopic: { findFirst: jest.fn(), update: jest.fn().mockResolvedValue({}), aggregate: jest.fn(), create: jest.fn() },
    socialPost: { update: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
  },
}));
jest.mock("@/lib/magnet/db", () => ({
  isMagnetConfigured: jest.fn(() => true),
  magnetQuery: jest.fn(() => {
    throw new Error("magnet DB must not be read");
  }),
}));
jest.mock("@/lib/blog/publish", () => ({ publishBlogTargets: jest.fn() }));
jest.mock("@/lib/blog/content-feature", () => ({ contentFeatureBlock: jest.fn().mockResolvedValue(null) }));
jest.mock("@/lib/wordpress/client", () => ({ wpTestConnection: jest.fn(), wpListCategories: jest.fn() }));

import prisma from "@/lib/prisma";
import { publishBlogTargets } from "@/lib/blog/publish";
import { publishBlogPostTo, rejectBlogPost, updateBlogDraft, addBlogTopic, listBlogClients } from "@/actions/blog";
import { magnetQuery } from "@/lib/magnet/db";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => jest.clearAllMocks());

it("listBlogClients lists active clients by scope and makes no magnet call", async () => {
  db.clientAccount.findMany.mockResolvedValue([
    { id: "c1", businessName: "Acme" },
    { id: "c2", businessName: "Beta" },
  ]);
  db.automationClient.findMany.mockResolvedValue([{ clientAccountId: "c2" }]);
  expect(await listBlogClients()).toEqual([
    { id: "c1", businessName: "Acme", scheduled: false },
    { id: "c2", businessName: "Beta", scheduled: true },
  ]);
  expect(db.clientAccount.findMany.mock.calls[0][0].where.status).toBe("ACTIVE");
  expect(magnetQuery).not.toHaveBeenCalled();
});

it("publishes to the chosen targets as the current user", async () => {
  db.blogPost.findUnique.mockResolvedValue({ clientAccountId: "c1" });
  (publishBlogTargets as jest.Mock).mockResolvedValue({ ok: true, status: "PUBLISHED" });
  const t = { wordpress: false, channels: ["GBP" as const] };
  expect(await publishBlogPostTo("b1", t)).toEqual({ ok: true, status: "PUBLISHED" });
  expect(publishBlogTargets).toHaveBeenCalledWith("b1", t, { userId: "u1" });
  expect(await publishBlogPostTo("b1", { wordpress: false, channels: [] })).toEqual({
    ok: false,
    error: "Choose at least one place to publish",
  });
});

it("reject re-queues a queued topic", async () => {
  db.blogPost.findFirst.mockResolvedValue({ driveDeliveredAt: null, id: "b1", status: "PENDING_APPROVAL", topicId: "t1", wpPostId: null, socialPosts: [{ status: "PENDING" }] });
  db.blogTopic.findFirst.mockResolvedValue({ source: "QUEUED", serpScore: null });
  expect(await rejectBlogPost("b1", "too generic")).toEqual({ ok: true });
  expect(db.blogPost.updateMany).toHaveBeenCalledWith(
    expect.objectContaining({ data: { status: "REJECTED", note: "too generic", approvedById: "u1" } }),
  );
  expect(db.blogTopic.update).toHaveBeenCalledWith({ where: { id: "t1" }, data: { status: "QUEUED" } });
});

it("reject sends a harder research keyword back to parked", async () => {
  db.blogPost.findFirst.mockResolvedValue({ id: "b1", status: "PENDING_APPROVAL", topicId: "t1", wpPostId: null, socialPosts: [] });
  db.blogTopic.findFirst.mockResolvedValue({ source: "RESEARCH", serpScore: 40 });
  await rejectBlogPost("b1", "");
  expect(db.blogTopic.update).toHaveBeenCalledWith({ where: { id: "t1" }, data: { status: "PARKED" } });
});

it("reject refuses a post that is live anywhere", async () => {
  db.blogPost.findFirst.mockResolvedValue({
    id: "b1",
    status: "PUBLISHED",
    topicId: null,
    wpPostId: null,
    socialPosts: [{ status: "PUBLISHED" }],
  });
  expect(await rejectBlogPost("b1", "")).toEqual({
    ok: false,
    error: "Only posts that haven't been published anywhere can be rejected",
  });
});

it("reject refuses a post delivered to Drive", async () => {
  db.blogPost.findFirst.mockResolvedValue({ id: "b1", status: "PUBLISHED", topicId: null, wpPostId: null, driveDeliveredAt: new Date(), socialPosts: [] });
  expect(await rejectBlogPost("b1", "")).toEqual({ ok: false, error: "Only posts that haven't been published anywhere can be rejected" });
});

it("publish is refused when the post's client has Content off, and for an unknown post", async () => {
  const { contentFeatureBlock } = jest.requireMock("@/lib/blog/content-feature");
  db.blogPost.findUnique.mockResolvedValue({ clientAccountId: "c1" });
  contentFeatureBlock.mockResolvedValueOnce("Acme doesn't have Content turned on");
  expect(await publishBlogPostTo("b1", { wordpress: true, channels: [] })).toEqual({ ok: false, error: "Acme doesn't have Content turned on" });
  expect(publishBlogTargets).not.toHaveBeenCalled();
  db.blogPost.findUnique.mockResolvedValue(null);
  expect(await publishBlogPostTo("zzz", { wordpress: true, channels: [] })).toEqual({ ok: false, error: "Post not found" });
});

it("draft edits are only allowed before publishing and respect limits", async () => {
  db.blogPost.findFirst.mockResolvedValue({ id: "b1", status: "PUBLISHED", wpPostId: 42, socialPosts: [] });
  expect(await updateBlogDraft("b1", { title: "New" })).toEqual({ ok: false, error: "The blog is already on WordPress, edit it there" });
  db.blogPost.findFirst.mockResolvedValue({
    id: "b1",
    status: "PUBLISHED",
    wpPostId: null,
    socialPosts: [{ id: "s0", channel: "GBP", status: "PUBLISHED" }],
  });
  expect(await updateBlogDraft("b1", { social: { GBP: "x" } })).toEqual({ ok: false, error: "GBP is already posted" });
  db.blogPost.findFirst.mockResolvedValue({
    id: "b1",
    status: "PENDING_APPROVAL",
    wpPostId: null,
    socialPosts: [{ id: "s1", channel: "X", status: "PENDING" }],
  });
  expect(await updateBlogDraft("b1", { social: { X: "x".repeat(281) } })).toEqual({
    ok: false,
    error: "X text must be at most 280 characters",
  });
  expect(await updateBlogDraft("b1", { title: "Fresh title", social: { X: "short" } })).toEqual({ ok: true });
  expect(db.blogPost.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { title: "Fresh title" } });
  expect(db.socialPost.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { text: "short" } });
});

it("addBlogTopic appends at the end of the queue", async () => {
  db.blogTopic.aggregate.mockResolvedValue({ _max: { position: 4 } });
  await addBlogTopic("cla", { topic: " Spring tune-ups ", keyword: "ac tune up" });
  expect(db.blogTopic.create).toHaveBeenCalledWith({
    data: { clientAccountId: "cla", topic: "Spring tune-ups", keyword: "ac tune up", notes: null, position: 5, createdById: "u1" },
  });
});
