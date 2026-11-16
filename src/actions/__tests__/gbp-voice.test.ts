/**
 * @jest-environment node
 */
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "u1" }) }));
jest.mock("@/lib/agencies/features", () => ({ clientHasFeature: jest.fn() }));
jest.mock("@/lib/gbp/voice-learner", () => ({ learnVoice: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { gbpReviewRecord: { findMany: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { clientHasFeature } from "@/lib/agencies/features";
import { learnVoice } from "@/lib/gbp/voice-learner";
import { clientWrittenReplyWhere } from "@/lib/gbp/voice-examples";
import { learnGbpReplyVoice } from "@/actions/gbp-voice";

const db = prisma as unknown as { gbpReviewRecord: { findMany: jest.Mock } };
const rec = { reviewId: "r", starRating: 5, comment: "Great", ownerReplyComment: "Thanks! Mike" };

beforeEach(() => {
  jest.clearAllMocks();
  (clientHasFeature as jest.Mock).mockResolvedValue(true);
});

it("refuses a client whose agency lacks tool:gbp (white label)", async () => {
  (clientHasFeature as jest.Mock).mockResolvedValue(false);
  expect(await learnGbpReplyVoice("wl1")).toEqual({ error: "GBP isn't turned on for this client's agency" });
  expect(clientHasFeature).toHaveBeenCalledWith("wl1", "tool:gbp");
  expect(db.gbpReviewRecord.findMany).not.toHaveBeenCalled();
});

it("needs at least 5 client-written replies", async () => {
  db.gbpReviewRecord.findMany.mockResolvedValueOnce([rec]).mockResolvedValueOnce([rec, rec]);
  expect(await learnGbpReplyVoice("c1")).toEqual({
    error: "Found 3 replies written by the client. Need at least 5 to learn a voice.",
  });
  expect(learnVoice).not.toHaveBeenCalled();
});

it("queries only client-written replies: up to 10 at ≤3★, the rest at ≥4★, 40 total", async () => {
  db.gbpReviewRecord.findMany.mockResolvedValueOnce(Array(4).fill(rec)).mockResolvedValueOnce(Array(6).fill(rec));
  (learnVoice as jest.Mock).mockResolvedValue({ signature: null, rules: "Short." });
  await learnGbpReplyVoice("c1");
  const [neg, pos] = db.gbpReviewRecord.findMany.mock.calls.map((c) => c[0]);
  expect(neg.where).toEqual({ ...clientWrittenReplyWhere("c1"), starRating: { lte: 3 } });
  expect(neg.take).toBe(10);
  expect(pos.where).toEqual({ ...clientWrittenReplyWhere("c1"), starRating: { gte: 4 } });
  expect(pos.take).toBe(36);
});

it("returns the learned voice and sample size", async () => {
  db.gbpReviewRecord.findMany.mockResolvedValueOnce(Array(2).fill(rec)).mockResolvedValueOnce(Array(10).fill(rec));
  (learnVoice as jest.Mock).mockResolvedValue({ signature: "Mike", rules: "Short." });
  expect(await learnGbpReplyVoice("c1")).toEqual({ signature: "Mike", replyInstructions: "Short.", sampleSize: 12 });
  expect((learnVoice as jest.Mock).mock.calls[0][0]).toHaveLength(12);
});

it("errors when the model gives nothing usable", async () => {
  db.gbpReviewRecord.findMany.mockResolvedValueOnce(Array(2).fill(rec)).mockResolvedValueOnce(Array(10).fill(rec));
  (learnVoice as jest.Mock).mockResolvedValue(null);
  expect(await learnGbpReplyVoice("c1")).toEqual({ error: "Couldn't learn a voice. Try again." });
});
