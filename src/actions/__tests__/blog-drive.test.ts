jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "u1", role: "ADMIN" }) }));
jest.mock("@/lib/agents/security/crypto", () => ({ decryptKey: (s: string) => s, encryptKey: (s: string) => s }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { blogPost: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/blog/publish", () => ({ publishBlogTargets: jest.fn() }));
jest.mock("@/lib/wordpress/client", () => ({ wpTestConnection: jest.fn(), wpListCategories: jest.fn() }));
jest.mock("@/lib/agencies/features", () => ({ clientHasFeature: jest.fn(), featureClientWhere: jest.fn(() => ({})) }));

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { publishBlogTargets } from "@/lib/blog/publish";
import { clientHasFeature } from "@/lib/agencies/features";
import { retryBlogDrive, publishBlogPostTo } from "@/actions/blog";

const find = (prisma as unknown as { blogPost: { findUnique: jest.Mock } }).blogPost.findUnique;

beforeEach(() => {
  jest.clearAllMocks();
  (requireAdminOrManager as jest.Mock).mockResolvedValue({ userId: "u1", role: "ADMIN" });
  (clientHasFeature as jest.Mock).mockResolvedValue(true);
  (publishBlogTargets as jest.Mock).mockResolvedValue({ ok: true, status: "PUBLISHED" });
});

it("refuses a user without access, like publishBlogPostTo", async () => {
  (requireAdminOrManager as jest.Mock).mockRejectedValue(new Error("Forbidden"));
  await expect(retryBlogDrive("p1")).rejects.toThrow("Forbidden");
  await expect(publishBlogPostTo("p1", { wordpress: false, channels: [], drive: true })).rejects.toThrow("Forbidden");
  expect(publishBlogTargets).not.toHaveBeenCalled();
});

it("refuses a client whose agency has no tool:content", async () => {
  find.mockResolvedValueOnce({ id: "p1", clientAccountId: "cA" });
  (clientHasFeature as jest.Mock).mockResolvedValue(false);
  const r = await retryBlogDrive("p1");
  expect(r.ok).toBe(false);
  expect(clientHasFeature).toHaveBeenCalledWith("cA", "tool:content");
  expect(publishBlogTargets).not.toHaveBeenCalled();
});

it("looks the post up by id then checks its own client's feature, never another's", async () => {
  find.mockResolvedValueOnce(null);
  expect(await retryBlogDrive("agency-b-post")).toEqual({ ok: false, error: "Post not found" });
  expect(clientHasFeature).not.toHaveBeenCalled();
  find.mockResolvedValueOnce({ id: "pA", clientAccountId: "clientOfA" }).mockResolvedValueOnce({ driveError: null, driveDeliveredAt: new Date() });
  expect(await retryBlogDrive("pA")).toEqual({ ok: true });
  expect(clientHasFeature).toHaveBeenCalledWith("clientOfA", "tool:content");
  expect(publishBlogTargets).toHaveBeenCalledWith("pA", { wordpress: false, channels: [], drive: true }, { userId: "u1" });
});

it("returns the stored plain error when Drive failed", async () => {
  find.mockResolvedValueOnce({ id: "p1", clientAccountId: "c1" }).mockResolvedValueOnce({ driveError: "This client has no Drive folder yet.", driveDeliveredAt: null });
  expect(await retryBlogDrive("p1")).toEqual({ ok: false, error: "This client has no Drive folder yet." });
});

it("publishBlogPostTo accepts a Drive-only target", async () => {
  const t = { wordpress: false, channels: [], drive: true };
  expect(await publishBlogPostTo("p1", t)).toEqual({ ok: true, status: "PUBLISHED" });
  expect(publishBlogTargets).toHaveBeenCalledWith("p1", t, { userId: "u1" });
});
