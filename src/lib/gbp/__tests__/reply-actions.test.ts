/**
 * @jest-environment node
 */
jest.mock("@/lib/agencies/google", () => ({ locationUsableByClient: jest.fn().mockResolvedValue(true) }));
jest.mock("@/lib/agencies/features", () => ({ featureBlockFor: jest.fn().mockResolvedValue(null) }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientAccount: { findUnique: jest.fn().mockResolvedValue(null) } } }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: jest.fn().mockResolvedValue(true) }));
jest.mock("@/lib/gbp/api", () => ({ replyToReview: jest.fn(), deleteReply: jest.fn() }));
jest.mock("@/lib/gbp/reply-drafter", () => ({ draftReviewReply: jest.fn().mockResolvedValue("draft") }));
jest.mock("@/lib/gbp/voice-examples", () => ({ pickVoiceExamples: jest.fn().mockResolvedValue([]) }));

import { discardGbpReplyDraftWith, postGbpReplyWith, deleteGbpReplyWith, draftGbpReplyWith } from "@/lib/gbp/reply-actions";
import { featureBlockFor } from "@/lib/agencies/features";
import { deleteReply, replyToReview } from "@/lib/gbp/api";
import type { GbpDb } from "@/lib/gbp/config";

const rec = { id: "rid", reviewId: "r1", clientAccountId: "c1", locationName: "accounts/1/locations/9", reviewer: "Sam", starRating: 5, comment: "Great", reviewCreateTime: null };

function makeDb(found: unknown = rec) {
  return {
    gbpPost: { findFirst: jest.fn(), updateMany: jest.fn(), updateManyAndReturn: jest.fn(), update: jest.fn(), create: jest.fn() },
    gbpReviewRecord: { findFirst: jest.fn().mockResolvedValue(found), update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    clientAccount: { findFirst: jest.fn() },
    gbpAutomationConfig: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), update: jest.fn() },
  } satisfies GbpDb;
}

beforeEach(() => {
  jest.clearAllMocks();
  (featureBlockFor as jest.Mock).mockResolvedValue(null);
});

it("discards a reply draft without calling Google", async () => {
  const db = makeDb();
  expect(await discardGbpReplyDraftWith(db, "r1")).toEqual({ ok: true });
  expect(db.gbpReviewRecord.updateMany).toHaveBeenCalledWith({
    where: { id: "rid", replyState: "DRAFTED" },
    data: { replyState: "NONE", draftText: null, draftedAt: null },
  });
  expect(deleteReply).not.toHaveBeenCalled();
});

it("refuses to discard a draft on a review that is no longer DRAFTED (e.g. POSTED)", async () => {
  const db = makeDb({ ...rec, replyState: "POSTED" });
  db.gbpReviewRecord.updateMany.mockResolvedValue({ count: 0 });
  expect(await discardGbpReplyDraftWith(db, "r1")).toEqual({ error: "Already handled" });
  expect(db.gbpReviewRecord.update).not.toHaveBeenCalled();
  expect(deleteReply).not.toHaveBeenCalled();
});

it("returns Not found when the db can't see the review (another agency)", async () => {
  const db = makeDb(null);
  expect(await discardGbpReplyDraftWith(db, "r1")).toEqual({ error: "Not found" });
  expect(await postGbpReplyWith(db, "r1", "Thanks", "u1")).toEqual({ error: "Not found" });
  expect(await deleteGbpReplyWith(db, "r1")).toEqual({ error: "Not found" });
  expect(await draftGbpReplyWith(db, "r1")).toEqual({ error: "Not found" });
  expect(replyToReview).not.toHaveBeenCalled();
  expect(db.gbpReviewRecord.update).not.toHaveBeenCalled();
  expect(db.gbpReviewRecord.updateMany).not.toHaveBeenCalled();
});

it("refuses when the client's agency has tool:gbp off", async () => {
  (featureBlockFor as jest.Mock).mockResolvedValue("Agency Designs doesn't have Business Profile turned on");
  const db = makeDb();
  expect("error" in (await postGbpReplyWith(db, "r1", "Thanks", "u1"))).toBe(true);
  expect("error" in (await deleteGbpReplyWith(db, "r1"))).toBe(true);
  expect("error" in (await discardGbpReplyDraftWith(db, "r1"))).toBe(true);
  expect(replyToReview).not.toHaveBeenCalled();
  expect(deleteReply).not.toHaveBeenCalled();
});

it("posts a reply and stamps who posted it", async () => {
  const db = makeDb();
  expect(await postGbpReplyWith(db, "r1", " Thanks ", "u1")).toEqual({ ok: true });
  expect(replyToReview).toHaveBeenCalledWith(rec.locationName, "r1", "Thanks");
  expect(db.gbpReviewRecord.update.mock.calls[0][0].data).toMatchObject({ replyState: "POSTED", postedByUserId: "u1", autoPosted: false });
});

it("drafts through the db and queues the draft", async () => {
  const db = makeDb();
  expect(await draftGbpReplyWith(db, "r1")).toEqual({ text: "draft" });
  expect(db.gbpReviewRecord.update.mock.calls[0][0].data).toMatchObject({ draftText: "draft", replyState: "DRAFTED" });
});
