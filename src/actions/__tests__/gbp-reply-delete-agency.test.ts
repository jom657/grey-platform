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
  default: { gbpReviewRecord: { findFirst: jest.fn(), update: jest.fn().mockResolvedValue({}) } },
}));
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(), isMagnetConfigured: () => false }));
jest.mock("@/lib/magnet/clients-admin", () => ({ updateMagnetClient: jest.fn() }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: async () => true, isGbpSetUp: () => true }));
jest.mock("@/lib/gbp/api", () => ({ listLocations: jest.fn(), listReviews: jest.fn(), replyToReview: jest.fn(), deleteReply: jest.fn() }));
jest.mock("@/lib/gbp/reply-drafter", () => ({ draftReviewReply: jest.fn() }));
jest.mock("@/lib/gbp/config", () => ({ getOrCreateGbpConfig: jest.fn(), pickGbpConfigPatch: jest.fn() }));
jest.mock("@/lib/gbp/mapping", () => ({ suggestLocationMatches: jest.fn() }));
jest.mock("@/lib/gbp/linkage", () => ({}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import prisma from "@/lib/prisma";
import { locationUsableByClient } from "@/lib/agencies/google";
import { deleteReply } from "@/lib/gbp/api";
import { deleteGbpReplyForRecord } from "@/actions/gbp";

const db = prisma as unknown as { gbpReviewRecord: { findFirst: jest.Mock } };

beforeEach(() => {
  jest.clearAllMocks();
  db.gbpReviewRecord.findFirst.mockResolvedValue({ reviewId: "r1", clientAccountId: "c1", locationName: "accounts/1/locations/9" });
});

it("refuses to delete a reply on a location the client's agency no longer owns", async () => {
  (locationUsableByClient as jest.Mock).mockResolvedValue(false);
  expect(await deleteGbpReplyForRecord("r1")).toEqual({ error: "This location isn't linked to the client's agency any more" });
  expect(deleteReply).not.toHaveBeenCalled();
});

it("deletes when the location is usable", async () => {
  (locationUsableByClient as jest.Mock).mockResolvedValue(true);
  expect(await deleteGbpReplyForRecord("r1")).toEqual({ ok: true });
  expect(deleteReply).toHaveBeenCalledWith("accounts/1/locations/9", "r1");
});

it("clears who posted the reply, so a reply the client writes later counts as theirs", async () => {
  (locationUsableByClient as jest.Mock).mockResolvedValue(true);
  await deleteGbpReplyForRecord("r1");
  const update = (prisma as unknown as { gbpReviewRecord: { update: jest.Mock } }).gbpReviewRecord.update;
  expect(update.mock.calls[0][0].data).toMatchObject({ postedByUserId: null, autoPosted: false });
});
