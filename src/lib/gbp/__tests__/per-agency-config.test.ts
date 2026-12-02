/**
 * @jest-environment node
 */
// One agency's GBP login health never gates another agency's GBP work (B0 review
// fix 1). Magnet's own GBP login is BROKEN while agency B's own login works: B's
// client can still post and reply, and Magnet's client is refused.
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u1", role: "ADMIN" })) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn(), findMany: jest.fn(async () => []) },
    agencyConnection: { findUnique: jest.fn() },
    clientConnection: { findUnique: jest.fn(async () => null) },
    platformConnection: { findUnique: jest.fn(async () => null) },
    gbpReviewRecord: { findUnique: jest.fn(), update: jest.fn() },
  },
}));
jest.mock("@/lib/gbp/api", () => ({ createLocalPost: jest.fn(async () => "posts/1"), replyToReview: jest.fn(async () => undefined) }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn(async () => ["accounts/1/locations/9"]) }));
jest.mock("@/lib/agencies/google", () => ({ locationUsableByClient: jest.fn(async () => true) }));
jest.mock("@/lib/agents/security/crypto", () => ({ decryptKey: (s: string) => s }));
jest.mock("@/lib/agencies/agency", () => ({ getAgencyForClient: jest.fn() }));

import prisma from "@/lib/prisma";
import { createLocalPost, replyToReview } from "@/lib/gbp/api";
import { isGbpConfigured, isGbpSetUp } from "@/lib/gbp/oauth";
import { gbpConnector } from "@/lib/blog/channels/gbp";
import { postGbpReplyForRecord } from "@/actions/gbp";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const CLIENT_AGENCY: Record<string, string> = { "c-magnet": "agency_magnet", "c-b": "agency_b" };
const GBP_LOGIN: Record<string, string> = { agency_magnet: "BROKEN", agency_b: "CONNECTED" };
const ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  db.clientAccount.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    // B3: a client's check runs the per-client resolver's walk (agency feature + pin + logins).
    CLIENT_AGENCY[where.id]
      ? { agencyId: CLIENT_AGENCY[where.id], agency: { kind: "WHITE_LABEL", features: ["tool:gbp"] }, dataSources: [] }
      : null,
  );
  db.agencyConnection.findUnique.mockImplementation(
    async ({ where }: { where: { agencyId_service: { agencyId: string; service: string } } }) => {
      const status = GBP_LOGIN[where.agencyId_service.agencyId];
      return where.agencyId_service.service === "GOOGLE_GBP" && status
        ? { id: `ac_${where.agencyId_service.agencyId}`, status, oauthClientId: "plat-id", secretsEnc: JSON.stringify({ refreshToken: "rt" }), agency: { name: "x" } }
        : null;
    },
  );
});
afterAll(() => {
  process.env = ENV;
});

it("checks the client's own agency, not Magnet's", async () => {
  expect(await isGbpConfigured({ clientAccountId: "c-b" })).toBe(true);
  expect(await isGbpConfigured({ clientAccountId: "c-magnet" })).toBe(false);
  expect(await isGbpConfigured({ agencyId: "agency_b" })).toBe(true);
  expect(await isGbpConfigured({ agencyId: "agency_magnet" })).toBe(false);
});

it("agency B's client can still post through Content while Magnet's GBP is broken", async () => {
  expect(await gbpConnector.isConnected("c-b")).toBe(true);
  await gbpConnector.publish({ clientAccountId: "c-b", text: "Hello", link: null, imageUrl: null } as never);
  expect(createLocalPost).toHaveBeenCalledTimes(1);
});

it("Magnet's client is refused while its login is broken", async () => {
  expect(await gbpConnector.isConnected("c-magnet")).toBe(false);
  await expect(
    gbpConnector.publish({ clientAccountId: "c-magnet", text: "Hello", link: null, imageUrl: null } as never),
  ).rejects.toThrow(/no working GBP login/);
  expect(createLocalPost).not.toHaveBeenCalled();
});

it("agency B's client can still reply to a review", async () => {
  db.gbpReviewRecord.findUnique.mockResolvedValue({ reviewId: "r1", clientAccountId: "c-b", locationName: "accounts/1/locations/9" });
  expect(await postGbpReplyForRecord("r1", "Thanks!")).toEqual({ ok: true });
  expect(replyToReview).toHaveBeenCalledWith("accounts/1/locations/9", "r1", "Thanks!");
});

it("a reply for Magnet's client is refused while Magnet's login is broken", async () => {
  db.gbpReviewRecord.findUnique.mockResolvedValue({ reviewId: "r2", clientAccountId: "c-magnet", locationName: "accounts/1/locations/9" });
  expect(await postGbpReplyForRecord("r2", "Thanks!")).toEqual({ error: "GBP is not configured" });
  expect(replyToReview).not.toHaveBeenCalled();
});

it("team-wide pages only need GBP sign-in set up, not any one agency's login", () => {
  expect(isGbpSetUp()).toBe(true);
  delete process.env.PLATFORM_GOOGLE_CLIENT_ID;
  expect(isGbpSetUp()).toBe(false);
});
