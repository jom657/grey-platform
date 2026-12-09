jest.mock("@/lib/agencies/features", () => ({ featureBlockFor: jest.fn().mockResolvedValue(null), featureClientWhere: () => ({}) }));
jest.mock("@/lib/agencies/google", () => ({ locationUsableByClient: async () => true }));
jest.mock("@/lib/agents/auth", () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "u1", role: "ADMIN" }),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { gbpPost: { updateMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) } },
}));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: async () => true, isGbpSetUp: () => true }));
jest.mock("@/lib/gbp/api", () => ({ createLocalPost: jest.fn(), uploadMedia: jest.fn() }));
jest.mock("@/lib/gbp/notify", () => ({ notifyGbpPost: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { approveGbpPost, attachGbpPostImage } from "@/actions/gbp-posts";
import prisma from "@/lib/prisma";
import { featureBlockFor } from "@/lib/agencies/features";
import { createLocalPost } from "@/lib/gbp/api";

const db = prisma as unknown as {
  gbpPost: { updateMany: jest.Mock; findFirst: jest.Mock; update: jest.Mock };
};

const queuedPost = {
  id: "p1",
  status: "QUEUED",
  locationName: "accounts/1/locations/2",
  body: "Hello",
  ctaType: "LEARN_MORE",
  ctaUrl: "https://x.com",
  imageUrl: "https://img",
};

beforeEach(() => jest.clearAllMocks());

it("publishes a queued post once and stamps the approver", async () => {
  db.gbpPost.findFirst.mockResolvedValue(queuedPost);
  db.gbpPost.updateMany.mockResolvedValue({ count: 1 });
  (createLocalPost as jest.Mock).mockResolvedValue("accounts/1/locations/2/localPosts/9");

  const res = await approveGbpPost("p1");
  expect(res).toEqual({ ok: true });
  expect(db.gbpPost.updateMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { id: "p1", status: "QUEUED" },
      data: expect.objectContaining({ status: "PUBLISHED", publishedByUserId: "u1" }),
    })
  );
  expect(createLocalPost).toHaveBeenCalledWith(
    "accounts/1/locations/2",
    expect.objectContaining({ summary: "Hello", cta: { actionType: "LEARN_MORE", url: "https://x.com" }, mediaSourceUrl: "https://img" })
  );
  expect(db.gbpPost.update).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ googlePostName: "accounts/1/locations/2/localPosts/9" }) })
  );
});

it("does not publish when the atomic claim is lost", async () => {
  db.gbpPost.findFirst.mockResolvedValue(queuedPost);
  db.gbpPost.updateMany.mockResolvedValue({ count: 0 });
  const res = await approveGbpPost("p1");
  expect(res.ok).toBe(false);
  expect(createLocalPost).not.toHaveBeenCalled();
});

it("reverts to QUEUED when the Google publish fails", async () => {
  db.gbpPost.findFirst.mockResolvedValue(queuedPost);
  db.gbpPost.updateMany.mockResolvedValue({ count: 1 });
  (createLocalPost as jest.Mock).mockRejectedValue(new Error("google 403"));

  const res = await approveGbpPost("p1");
  expect(res.ok).toBe(false);
  expect(db.gbpPost.update).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ status: "QUEUED", error: "google 403" }) })
  );
});

it("refuses a post that is not awaiting approval", async () => {
  db.gbpPost.findFirst.mockResolvedValue({ ...queuedPost, status: "PUBLISHED" });
  const res = await approveGbpPost("p1");
  expect(res.ok).toBe(false);
  expect(db.gbpPost.updateMany).not.toHaveBeenCalled();
});

it("refuses to attach an image when the client's agency has tool:gbp off", async () => {
  (prisma.gbpPost as unknown as { findUnique: jest.Mock }).findUnique.mockResolvedValue({ clientAccountId: "c1" });
  (featureBlockFor as jest.Mock).mockResolvedValueOnce("off");
  const res = await attachGbpPostImage("p1", { publicUrl: "https://img" });
  expect(res).toEqual({ ok: false, error: "off" });
  expect(db.gbpPost.update).not.toHaveBeenCalled();
});
