/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { gbpReviewRecord: { findMany: jest.fn() } },
}));

jest.mock("@/lib/gbp/api", () => ({}));
jest.mock("@/lib/gbp/linkage", () => ({}));

import prisma from "@/lib/prisma";
import { reviewUpsertData } from "@/lib/gbp/sync";
import {
  clientWrittenReplyWhere,
  ratingBand,
  toVoiceExample,
  pickVoiceExamples,
  VOICE_TRIM,
} from "@/lib/gbp/voice-examples";

const db = prisma as unknown as { gbpReviewRecord: { findMany: jest.Mock } };
const rec = (id: string, stars: number) => ({ reviewId: id, starRating: stars, comment: `c${id}`, ownerReplyComment: `r${id}` });

beforeEach(() => jest.clearAllMocks());

it("client-written filter requires a live reply that MagnetOS didn't post", () => {
  expect(clientWrittenReplyWhere("c1")).toEqual({
    clientAccountId: "c1",
    replyState: "POSTED",
    ownerReplyComment: { not: null },
    postedByUserId: null,
    autoPosted: false,
  });
});

it("a reply synced from Google (written there by the client) matches the filter", () => {
  // Real sync output, not a hand-built row: sync sets postedAt on every Google
  // reply, so the filter must not rely on postedAt.
  const synced = {
    ...reviewUpsertData({
      reviewId: "g1", name: "accounts/1/locations/2", reviewer: "Sam", starRating: 5, comment: "Great",
      createTime: "2026-01-01T00:00:00Z", reply: { comment: "Thanks Sam! Mike", updateTime: "2026-01-02T00:00:00Z" },
      clientAccountId: "c1",
    }),
    postedByUserId: null, // schema defaults; sync never writes these
    autoPosted: false,
  } as Record<string, unknown>;
  const where = clientWrittenReplyWhere("c1") as Record<string, unknown>;
  for (const [k, v] of Object.entries(where)) {
    if (v && typeof v === "object" && "not" in v) expect(synced[k]).not.toBeNull();
    else expect(synced[k]).toEqual(v);
  }
});

it("bands ratings", () => {
  expect([5, 4, 3, 2, 1].map(ratingBand)).toEqual(["positive", "positive", "neutral", "negative", "negative"]);
});

it("star-only reviews read as no written comment", () => {
  expect(toVoiceExample({ starRating: 5, comment: null, ownerReplyComment: "Thanks!" }).review).toBe("(no written comment)");
});

it("trims long text to 600 chars", () => {
  expect(VOICE_TRIM).toBe(600);
  const ex = toVoiceExample({ starRating: 5, comment: "a".repeat(900), ownerReplyComment: "b".repeat(900) });
  expect(ex.review.length).toBeLessThanOrEqual(600);
  expect(ex.reply.length).toBeLessThanOrEqual(600);
});

it("prefers the same band, then fills from any band, capped at the limit", async () => {
  db.gbpReviewRecord.findMany
    .mockResolvedValueOnce([rec("a", 5), rec("b", 4)])
    .mockResolvedValueOnce([rec("c", 2), rec("d", 3), rec("e", 1)]);
  const out = await pickVoiceExamples("c1", 5);
  expect(out.map((e) => e.reply)).toEqual(["ra", "rb", "rc", "rd", "re"]);
  const [first, second] = db.gbpReviewRecord.findMany.mock.calls.map((c) => c[0]);
  expect(first.where).toEqual({ ...clientWrittenReplyWhere("c1"), starRating: { in: [4, 5] } });
  expect(first.take).toBe(5);
  expect(second.where).toEqual({ ...clientWrittenReplyWhere("c1"), reviewId: { notIn: ["a", "b"] } });
  expect(second.take).toBe(3);
});

it("skips the fallback query when the same band fills the limit", async () => {
  db.gbpReviewRecord.findMany.mockResolvedValueOnce([rec("a", 1), rec("b", 2)]);
  const out = await pickVoiceExamples("c1", 1, 2);
  expect(out).toHaveLength(2);
  expect(db.gbpReviewRecord.findMany).toHaveBeenCalledTimes(1);
});

it("returns [] when the query throws", async () => {
  db.gbpReviewRecord.findMany.mockRejectedValue(new Error("db down"));
  expect(await pickVoiceExamples("c1", 5)).toEqual([]);
});
