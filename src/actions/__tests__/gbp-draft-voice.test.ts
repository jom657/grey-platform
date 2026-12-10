/**
 * @jest-environment node
 */
jest.mock("@/lib/agencies/features", () => ({ featureBlockFor: jest.fn().mockResolvedValue(null), featureClientWhere: () => ({}) }));
jest.mock("@/lib/agencies/google", () => ({ locationUsableByClient: jest.fn(), clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ agencyHasGbpLogin: jest.fn() }));
jest.mock("@/lib/agencies/scope", () => ({ clientScopeWhere: () => ({}), getAgencyScope: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "u1" }) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    gbpReviewRecord: { findFirst: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    gbpAutomationConfig: { findFirst: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(), isMagnetConfigured: () => false }));
jest.mock("@/lib/magnet/clients-admin", () => ({ updateMagnetClient: jest.fn() }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: async () => true, isGbpSetUp: () => true }));
jest.mock("@/lib/gbp/api", () => ({ listLocations: jest.fn(), listReviews: jest.fn(), replyToReview: jest.fn(), deleteReply: jest.fn() }));
jest.mock("@/lib/gbp/reply-drafter", () => ({ draftReviewReply: jest.fn().mockResolvedValue("draft") }));
jest.mock("@/lib/gbp/voice-examples", () => ({ pickVoiceExamples: jest.fn() }));
jest.mock("@/lib/gbp/config", () => ({ getOrCreateGbpConfig: jest.fn(), pickGbpConfigPatch: jest.fn() }));
jest.mock("@/lib/gbp/mapping", () => ({ suggestLocationMatches: jest.fn() }));
jest.mock("@/lib/gbp/linkage", () => ({}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import prisma from "@/lib/prisma";
import { draftReviewReply } from "@/lib/gbp/reply-drafter";
import { pickVoiceExamples } from "@/lib/gbp/voice-examples";
import { draftGbpReplyForRecord } from "@/actions/gbp";

const db = prisma as unknown as { gbpReviewRecord: { findFirst: jest.Mock }; clientAccount: { findUnique: jest.Mock } };

it("drafts a manual reply with the client's own past replies as examples", async () => {
  const ex = { starRating: 5, review: "Great", reply: "Thanks Sam!! Mike" };
  db.gbpReviewRecord.findFirst.mockResolvedValue({
    reviewId: "r1", clientAccountId: "c1", locationName: "l", reviewer: "Sam", starRating: 5, comment: "Great", reviewCreateTime: null,
  });
  db.clientAccount.findUnique.mockResolvedValue({ aiContext: "Roofer" });
  (prisma as unknown as { gbpAutomationConfig: { findFirst: jest.Mock } }).gbpAutomationConfig.findFirst.mockResolvedValue({ signature: "Mike", replyInstructions: "Short" });
  (pickVoiceExamples as jest.Mock).mockResolvedValue([ex]);

  expect(await draftGbpReplyForRecord("r1")).toEqual({ text: "draft" });
  expect(pickVoiceExamples).toHaveBeenCalledWith("c1", 5);
  expect((draftReviewReply as jest.Mock).mock.calls[0][1]).toEqual({
    businessInfo: "Roofer", signature: "Mike", replyInstructions: "Short", examples: [ex],
  });
});
