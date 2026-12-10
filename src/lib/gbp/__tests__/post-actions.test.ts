/**
 * @jest-environment node
 */
jest.mock("@/lib/agencies/google", () => ({ locationUsableByClient: jest.fn().mockResolvedValue(true) }));
jest.mock("@/lib/agencies/features", () => ({ featureBlockFor: jest.fn().mockResolvedValue(null) }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientAccount: { findUnique: jest.fn() } } }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: jest.fn().mockResolvedValue(true) }));
jest.mock("@/lib/gbp/api", () => ({ createLocalPost: jest.fn() }));
jest.mock("@/lib/gbp/content", () => ({ getPostProvider: jest.fn() }));
jest.mock("@/lib/gbp/media", () => ({ pickPostImage: jest.fn() }));

import { approveGbpPostWith, editGbpPostWith, discardGbpPostWith } from "@/lib/gbp/post-actions";
import { featureBlockFor } from "@/lib/agencies/features";
import { createLocalPost } from "@/lib/gbp/api";
import type { GbpDb } from "@/lib/gbp/config";

const post = { id: "p1", clientAccountId: "c1", status: "QUEUED", locationName: "accounts/1/locations/2", body: "Hi", ctaType: null, ctaUrl: null, imageUrl: null };

function makeDb(found: unknown = post, claims: number[] = [1, 0]) {
  const updateMany = jest.fn();
  for (const c of claims) updateMany.mockResolvedValueOnce({ count: c });
  return {
    gbpPost: { findFirst: jest.fn().mockResolvedValue(found), updateMany, update: jest.fn().mockResolvedValue({}) },
    gbpReviewRecord: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    clientAccount: { findFirst: jest.fn() },
    gbpAutomationConfig: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
  } satisfies GbpDb;
}

beforeEach(() => {
  jest.clearAllMocks();
  (featureBlockFor as jest.Mock).mockResolvedValue(null);
});

it("approves a queued post once; a second approve is refused", async () => {
  const db = makeDb();
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: true });
  db.gbpPost.findFirst.mockResolvedValue({ ...post, status: "PUBLISHED" });
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: false, error: "Already handled" });
  expect(createLocalPost).toHaveBeenCalledTimes(1);
});

it("refuses when the claim is lost to another approval", async () => {
  const db = makeDb(post, [0]);
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: false, error: "Already handled" });
  expect(createLocalPost).not.toHaveBeenCalled();
});

it("returns Not found when the db can't see the post (another agency)", async () => {
  const db = makeDb(null);
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: false, error: "Not found" });
  expect(await editGbpPostWith(db, "p1", { body: "x" })).toEqual({ ok: false, error: "Not found" });
  expect(await discardGbpPostWith(db, "p1")).toEqual({ ok: false, error: "Not found" });
  expect(db.gbpPost.update).not.toHaveBeenCalled();
});

it("refuses every post write when the client's agency has tool:gbp off", async () => {
  (featureBlockFor as jest.Mock).mockResolvedValue("Agency Designs doesn't have Business Profile turned on");
  const db = makeDb();
  expect((await approveGbpPostWith(db, "p1", "u1")).ok).toBe(false);
  expect((await editGbpPostWith(db, "p1", { body: "x" })).ok).toBe(false);
  expect((await discardGbpPostWith(db, "p1")).ok).toBe(false);
  expect(featureBlockFor).toHaveBeenCalledWith("c1", ["tool:gbp"], "Business Profile");
  expect(db.gbpPost.updateMany).not.toHaveBeenCalled();
  expect(db.gbpPost.update).not.toHaveBeenCalled();
  expect(createLocalPost).not.toHaveBeenCalled();
});

it("edits only the fields given", async () => {
  const db = makeDb(post, [1]);
  expect(await editGbpPostWith(db, "p1", { body: "New" })).toEqual({ ok: true });
  expect(db.gbpPost.updateMany).toHaveBeenCalledWith({ where: { id: "p1", status: "QUEUED" }, data: { body: "New" } });
});

describe("a post that has left the queue is Already handled", () => {
  const { regenerateGbpPostWith } = jest.requireActual("@/lib/gbp/post-actions") as typeof import("@/lib/gbp/post-actions");
  const { getPostProvider } = jest.requireMock("@/lib/gbp/content") as { getPostProvider: jest.Mock };
  const ALREADY = { ok: false, error: "Already handled" };
  const published = { ...post, status: "PUBLISHED" };
  const withConfig = (db: ReturnType<typeof makeDb>) => {
    db.gbpAutomationConfig.findFirst.mockResolvedValue({ clientAccountId: "c1", postContentStrategy: "AI" });
    return db;
  };
  const generate = jest.fn();
  beforeEach(() => {
    generate.mockReset().mockResolvedValue({ body: "Fresh copy", angle: "tips" });
    getPostProvider.mockReturnValue({ generate });
  });

  it("editing a PUBLISHED post changes nothing", async () => {
    const db = makeDb(published, [0]);
    expect(await editGbpPostWith(db, "p1", { body: "x" })).toEqual(ALREADY);
    expect(db.gbpPost.update).not.toHaveBeenCalled();
  });

  it("an edit writes only while the post is still QUEUED", async () => {
    const db = makeDb(post, [0]);
    expect(await editGbpPostWith(db, "p1", { body: "x" })).toEqual(ALREADY);
    expect(db.gbpPost.updateMany).toHaveBeenCalledWith({ where: { id: "p1", status: "QUEUED" }, data: { body: "x" } });
  });

  it("discarding a PUBLISHED post changes nothing; a FAILED one can go", async () => {
    const db = makeDb(published, [0]);
    expect(await discardGbpPostWith(db, "p1")).toEqual(ALREADY);
    expect(db.gbpPost.update).not.toHaveBeenCalled();
    const db2 = makeDb({ ...post, status: "FAILED" }, [1]);
    expect(await discardGbpPostWith(db2, "p1")).toEqual({ ok: true });
    expect(db2.gbpPost.updateMany).toHaveBeenCalledWith({ where: { id: "p1", status: { in: ["QUEUED", "FAILED"] } }, data: { status: "DISCARDED" } });
  });

  it("regenerating a PUBLISHED post is refused before the LLM call", async () => {
    const db = withConfig(makeDb(published, []));
    expect(await regenerateGbpPostWith(db, "p1")).toEqual(ALREADY);
    expect(generate).not.toHaveBeenCalled();
    expect(db.gbpPost.update).not.toHaveBeenCalled();
  });

  it("a post published during the LLM call is not overwritten", async () => {
    const db = withConfig(makeDb(post, [0]));
    expect(await regenerateGbpPostWith(db, "p1")).toEqual(ALREADY);
    expect(generate).toHaveBeenCalled();
    expect(db.gbpPost.update).not.toHaveBeenCalled();
    expect(db.gbpPost.updateMany.mock.calls[0][0].where).toEqual({ id: "p1", status: { in: ["QUEUED", "FAILED"] } });
  });

  it("regenerating a FAILED post still puts it back in the queue", async () => {
    const db = withConfig(makeDb({ ...post, status: "FAILED", imageUrl: "https://x/img.jpg" }, [1]));
    expect(await regenerateGbpPostWith(db, "p1")).toEqual({ ok: true });
    expect(db.gbpPost.updateMany.mock.calls[0][0].data).toMatchObject({ body: "Fresh copy", status: "QUEUED", error: null });
  });
});
