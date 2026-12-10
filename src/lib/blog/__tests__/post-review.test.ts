jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));

import { updateBlogDraftWith, rejectBlogPostWith } from "@/lib/blog/post-review";
import { rejectResearchWith } from "@/lib/blog/research/reject";

function makeDb() {
  return {
    blogPost: { findFirst: jest.fn(), update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    blogTopic: { findFirst: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    socialPost: { update: jest.fn().mockResolvedValue({}) },
    blogKeywordResearch: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findFirst: jest.fn() },
  };
}
const draft = (over = {}) => ({
  id: "b1", status: "PENDING_APPROVAL", wpPostId: null, topicId: "t1", driveDeliveredAt: null,
  socialPosts: [{ id: "s1", channel: "GBP", status: "PENDING" }], ...over,
});

describe("rejectBlogPostWith", () => {
  it("rejects with an atomic claim and re-queues the topic", async () => {
    const db = makeDb();
    db.blogPost.findFirst.mockResolvedValue(draft());
    db.blogTopic.findFirst.mockResolvedValue({ source: "QUEUED", serpScore: null });
    expect(await rejectBlogPostWith(db as never, "b1", " too generic ", "u1")).toEqual({ ok: true });
    const arg = db.blogPost.updateMany.mock.calls[0][0];
    expect(arg.where).toMatchObject({ id: "b1", wpPostId: null, driveDeliveredAt: null });
    expect(arg.where.status).toEqual({ notIn: ["PUBLISHING", "REJECTED"] });
    expect(arg.data).toEqual({ status: "REJECTED", note: "too generic", approvedById: "u1" });
    expect(db.blogTopic.update).toHaveBeenCalledWith({ where: { id: "t1" }, data: { status: "QUEUED" } });
  });
  it("is Not found for an invisible post and refuses a live one", async () => {
    const db = makeDb();
    db.blogPost.findFirst.mockResolvedValue(null);
    expect(await rejectBlogPostWith(db as never, "x", "", "u1")).toEqual({ ok: false, error: "Not found" });
    db.blogPost.findFirst.mockResolvedValue(draft({ wpPostId: 5 }));
    const r = await rejectBlogPostWith(db as never, "b1", "", "u1");
    expect(r.ok).toBe(false);
    expect(db.blogPost.updateMany).not.toHaveBeenCalled();
  });
  it("says Already handled when the claim loses a race and leaves the topic alone", async () => {
    const db = makeDb();
    db.blogPost.findFirst.mockResolvedValue(draft());
    db.blogPost.updateMany.mockResolvedValue({ count: 0 });
    expect(await rejectBlogPostWith(db as never, "b1", "", "u1")).toEqual({ ok: false, error: "Already handled" });
    expect(db.blogTopic.update).not.toHaveBeenCalled();
  });
});

describe("updateBlogDraftWith", () => {
  it("saves a title and a social text", async () => {
    const db = makeDb();
    db.blogPost.findFirst.mockResolvedValue(draft());
    expect(await updateBlogDraftWith(db as never, "b1", { title: "New title", social: { GBP: "hi" } })).toEqual({ ok: true });
    expect(db.blogPost.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { title: "New title" } });
    expect(db.socialPost.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { text: "hi" } });
  });
  it("is Not found when invisible, and refuses edits once on WordPress", async () => {
    const db = makeDb();
    db.blogPost.findFirst.mockResolvedValue(null);
    expect(await updateBlogDraftWith(db as never, "x", { title: "t" })).toEqual({ ok: false, error: "Not found" });
    db.blogPost.findFirst.mockResolvedValue(draft({ wpPostId: 9 }));
    expect((await updateBlogDraftWith(db as never, "b1", { title: "t" })).ok).toBe(false);
  });
});

describe("rejectResearchWith", () => {
  it("claims only from PENDING_APPROVAL", async () => {
    const db = makeDb();
    db.blogKeywordResearch.findFirst.mockResolvedValue({ id: "r1" });
    expect(await rejectResearchWith(db as never, "r1", " no ", "u1")).toEqual({ ok: true });
    const arg = db.blogKeywordResearch.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ id: "r1", status: "PENDING_APPROVAL" });
    expect(arg.data).toMatchObject({ status: "REJECTED", rejectNote: "no", decidedById: "u1" });
  });
  it("Not found when invisible, refuses when the claim loses", async () => {
    const db = makeDb();
    db.blogKeywordResearch.findFirst.mockResolvedValue(null);
    expect(await rejectResearchWith(db as never, "x", "", "u1")).toEqual({ ok: false, error: "Not found" });
    db.blogKeywordResearch.findFirst.mockResolvedValue({ id: "r1" });
    db.blogKeywordResearch.updateMany.mockResolvedValue({ count: 0 });
    expect(await rejectResearchWith(db as never, "r1", "", "u1")).toEqual({ ok: false, error: "This keyword list was already approved or rejected" });
  });
});
