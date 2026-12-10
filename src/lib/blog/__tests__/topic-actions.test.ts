jest.mock("@/lib/blog/content-feature", () => ({ contentFeatureBlock: jest.fn().mockResolvedValue(null) }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));

import { contentFeatureBlock } from "@/lib/blog/content-feature";
import {
  addBlogTopicWith,
  moveBlogTopicWith,
  deleteBlogTopicWith,
  setBlogTopicParkedWith,
  type BlogDb,
} from "@/lib/blog/topic-actions";

const block = contentFeatureBlock as jest.Mock;

function makeDb(over: Record<string, Record<string, jest.Mock>> = {}) {
  const db = {
    clientAccount: { findFirst: jest.fn().mockResolvedValue({ id: "c1" }) },
    blogTopic: {
      findFirst: jest.fn(),
      aggregate: jest.fn().mockResolvedValue({ _max: { position: 3 } }),
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
    ...over,
  };
  return db as typeof db & BlogDb;
}

beforeEach(() => {
  jest.clearAllMocks();
  block.mockResolvedValue(null);
});

describe("addBlogTopicWith", () => {
  it("appends a queued topic at the end, cleaned, owned by the user", async () => {
    const db = makeDb();
    const r = await addBlogTopicWith(db, "c1", { topic: " Roof — repair ", keyword: " k ", notes: "" }, "u1");
    expect(r).toEqual({ ok: true });
    expect(db.blogTopic.create).toHaveBeenCalledWith({
      data: { clientAccountId: "c1", topic: "Roof, repair", keyword: "k", notes: null, position: 4, createdById: "u1" },
    });
  });
  it("proves the client through db before asking about the feature", async () => {
    const db = makeDb();
    db.clientAccount.findFirst.mockResolvedValue(null);
    expect(await addBlogTopicWith(db, "other", { topic: "x" }, "u1")).toEqual({ ok: false, error: "Not found" });
    expect(block).not.toHaveBeenCalled();
    expect(db.blogTopic.create).not.toHaveBeenCalled();
  });
  it("refuses when Content is off for the agency", async () => {
    block.mockResolvedValue("Content is off");
    const db = makeDb();
    expect(await addBlogTopicWith(db, "c1", { topic: "x" }, "u1")).toEqual({ ok: false, error: "Content is off" });
    expect(db.blogTopic.create).not.toHaveBeenCalled();
  });
  it("needs a topic", async () => {
    expect(await addBlogTopicWith(makeDb(), "c1", { topic: "  " }, "u1")).toEqual({ ok: false, error: "Enter a topic" });
  });
});

describe("moveBlogTopicWith", () => {
  it("swaps positions with the neighbouring queued topic", async () => {
    const db = makeDb();
    db.blogTopic.findFirst
      .mockResolvedValueOnce({ id: "t2", clientAccountId: "c1", position: 2, status: "QUEUED" })
      .mockResolvedValueOnce({ id: "t1", position: 1 });
    expect(await moveBlogTopicWith(db, "t2", "up")).toEqual({ ok: true });
    expect(db.blogTopic.update).toHaveBeenCalledWith({ where: { id: "t2" }, data: { position: 1 } });
    expect(db.blogTopic.update).toHaveBeenCalledWith({ where: { id: "t1" }, data: { position: 2 } });
  });
  it("is Not found for a topic db cannot see, and a no-op at the edge", async () => {
    const db = makeDb();
    db.blogTopic.findFirst.mockResolvedValueOnce(null);
    expect(await moveBlogTopicWith(db, "x", "up")).toEqual({ ok: false, error: "Not found" });
    db.blogTopic.findFirst
      .mockResolvedValueOnce({ id: "t1", clientAccountId: "c1", position: 1 })
      .mockResolvedValueOnce(null);
    expect(await moveBlogTopicWith(db, "t1", "up")).toEqual({ ok: true });
    expect(db.blogTopic.update).not.toHaveBeenCalled();
  });
});

describe("deleteBlogTopicWith", () => {
  it("deletes only queued or parked topics", async () => {
    const db = makeDb();
    db.blogTopic.findFirst.mockResolvedValue({ id: "t1" });
    expect(await deleteBlogTopicWith(db, "t1")).toEqual({ ok: true });
    expect(db.blogTopic.deleteMany).toHaveBeenCalledWith({ where: { id: "t1", status: { in: ["QUEUED", "PARKED"] } } });
  });
  it("explains a used topic, and is Not found for an invisible one", async () => {
    const db = makeDb();
    db.blogTopic.findFirst.mockResolvedValue({ id: "t1" });
    db.blogTopic.deleteMany.mockResolvedValue({ count: 0 });
    expect(await deleteBlogTopicWith(db, "t1")).toEqual({
      ok: false,
      error: "This topic is already being written, so it can't be removed",
    });
    db.blogTopic.findFirst.mockResolvedValue(null);
    expect(await deleteBlogTopicWith(db, "x")).toEqual({ ok: false, error: "Not found" });
  });
});

describe("setBlogTopicParkedWith", () => {
  it("parks a queued topic and unparks a parked one with an atomic claim", async () => {
    const db = makeDb();
    db.blogTopic.findFirst.mockResolvedValue({ id: "t1", status: "QUEUED" });
    expect(await setBlogTopicParkedWith(db, "t1", true)).toEqual({ ok: true });
    expect(db.blogTopic.updateMany).toHaveBeenLastCalledWith({
      where: { id: "t1", status: "QUEUED" },
      data: { status: "PARKED" },
    });
    db.blogTopic.findFirst.mockResolvedValue({ id: "t1", status: "PARKED" });
    expect(await setBlogTopicParkedWith(db, "t1", false)).toEqual({ ok: true });
    expect(db.blogTopic.updateMany).toHaveBeenLastCalledWith({
      where: { id: "t1", status: "PARKED" },
      data: { status: "QUEUED" },
    });
  });
  it("refuses a USED topic", async () => {
    const db = makeDb();
    db.blogTopic.findFirst.mockResolvedValue({ id: "t1", status: "USED" });
    const r = await setBlogTopicParkedWith(db, "t1", true);
    expect(r.ok).toBe(false);
    expect(db.blogTopic.updateMany).not.toHaveBeenCalled();
  });
  it("says Already handled when the claim loses a race, Not found when invisible", async () => {
    const db = makeDb();
    db.blogTopic.findFirst.mockResolvedValue({ id: "t1", status: "QUEUED" });
    db.blogTopic.updateMany.mockResolvedValue({ count: 0 });
    expect(await setBlogTopicParkedWith(db, "t1", true)).toEqual({ ok: false, error: "Already handled" });
    db.blogTopic.findFirst.mockResolvedValue(null);
    expect(await setBlogTopicParkedWith(db, "x", true)).toEqual({ ok: false, error: "Not found" });
  });
});
