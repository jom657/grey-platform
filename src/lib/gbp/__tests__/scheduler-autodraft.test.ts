/**
 * @jest-environment node
 */
jest.mock("@/lib/agencies/features", () => ({ featureClientWhere: () => ({}) }));
jest.mock("@/lib/agencies/google", () => ({ locationUsableByClient: jest.fn() }));
jest.mock("@/lib/gbp/api", () => ({ replyToReview: jest.fn() }));
jest.mock("@/lib/gbp/sync", () => ({ syncGbpReviewsForClient: jest.fn() }));
jest.mock("@/lib/gbp/notify", () => ({ notifyGbpReview: jest.fn() }));
jest.mock("@/lib/gbp/reply-drafter", () => ({ draftReviewReply: jest.fn().mockResolvedValue("draft") }));
jest.mock("@/lib/gbp/voice-examples", () => ({ pickVoiceExamples: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    gbpAutomationConfig: { findMany: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
    gbpReviewRecord: { findMany: jest.fn(), update: jest.fn().mockResolvedValue({}) },
  },
}));

import prisma from "@/lib/prisma";
import { draftReviewReply } from "@/lib/gbp/reply-drafter";
import { pickVoiceExamples } from "@/lib/gbp/voice-examples";
import { tickGbpAutoDraft } from "@/lib/gbp/scheduler";

const db = prisma as unknown as {
  gbpAutomationConfig: { findMany: jest.Mock };
  clientAccount: { findUnique: jest.Mock };
  gbpReviewRecord: { findMany: jest.Mock };
};

it("auto-drafts with the client's own past replies as examples", async () => {
  const ex = { starRating: 2, review: "Late", reply: "Sorry Bob, call me. Mike" };
  (pickVoiceExamples as jest.Mock).mockResolvedValue([ex]);
  db.gbpAutomationConfig.findMany.mockResolvedValue([{ clientAccountId: "c1", signature: "Mike", replyInstructions: null }]);
  db.clientAccount.findUnique.mockResolvedValue({ aiContext: "Roofer" });
  db.gbpReviewRecord.findMany.mockResolvedValue([
    { reviewId: "r1", locationName: "l", reviewer: "Ann", starRating: 1, comment: "Bad", reviewCreateTime: null },
  ]);

  await tickGbpAutoDraft();

  expect(pickVoiceExamples).toHaveBeenCalledWith("c1", 1);
  expect((draftReviewReply as jest.Mock).mock.calls[0][2]).toEqual({ clientAccountId: "c1" });
  expect((draftReviewReply as jest.Mock).mock.calls[0][1]).toEqual({
    businessInfo: "Roofer",
    signature: "Mike",
    replyInstructions: null,
    examples: [ex],
  });
});
