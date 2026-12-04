jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "u1", role: "ADMIN" }) }));
jest.mock("@/lib/agents/security/crypto", () => ({ decryptKey: (s: string) => s, encryptKey: (s: string) => s }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { blogPost: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/blog/publish", () => ({ publishBlogTargets: jest.fn() }));
jest.mock("@/lib/wordpress/client", () => ({ wpTestConnection: jest.fn(), wpListCategories: jest.fn() }));
jest.mock("@/lib/agencies/features", () => ({ featureBlockFor: jest.fn(), featureClientWhere: jest.fn(() => ({})) }));

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { publishBlogTargets } from "@/lib/blog/publish";
import { featureBlockFor } from "@/lib/agencies/features";
import { retryBlogDrive, publishBlogPostTo } from "@/actions/blog";

const find = (prisma as unknown as { blogPost: { findUnique: jest.Mock } }).blogPost.findUnique;
const KEYS = ["tool:content", "automation:blog-social"];

// Two agencies, each with a client and a post. Agency B has Content off.
const POSTS: Record<string, { id: string; clientAccountId: string }> = {
  postA: { id: "postA", clientAccountId: "clientOfA" },
  postB: { id: "postB", clientAccountId: "clientOfB" },
};

beforeEach(() => {
  jest.clearAllMocks();
  (requireAdminOrManager as jest.Mock).mockResolvedValue({ userId: "u1", role: "ADMIN" });
  (publishBlogTargets as jest.Mock).mockResolvedValue({ ok: true, status: "PUBLISHED" });
  (featureBlockFor as jest.Mock).mockImplementation(async (clientId: string) => (clientId === "clientOfB" ? "Agency B doesn't have Content turned on" : null));
  find.mockImplementation(async (args: { where: { id: string }; select: Record<string, boolean> }) => {
    const p = POSTS[args.where.id];
    if (!p) return null;
    return args.select?.driveError ? { driveError: null, driveDeliveredAt: new Date() } : p;
  });
});

it("refuses a user without access, like publishBlogPostTo", async () => {
  (requireAdminOrManager as jest.Mock).mockRejectedValue(new Error("Forbidden"));
  await expect(retryBlogDrive("postA")).rejects.toThrow("Forbidden");
  await expect(publishBlogPostTo("postA", { wordpress: false, channels: [], drive: true })).rejects.toThrow("Forbidden");
  expect(publishBlogTargets).not.toHaveBeenCalled();
});

it("an unknown post is not found and nothing is checked or published", async () => {
  expect(await retryBlogDrive("nope")).toEqual({ ok: false, error: "Post not found" });
  expect(featureBlockFor).not.toHaveBeenCalled();
  expect(publishBlogTargets).not.toHaveBeenCalled();
});

it("retry works per post: agency A's post goes through with A's client, agency B's is blocked", async () => {
  expect(await retryBlogDrive("postA")).toEqual({ ok: true });
  expect(featureBlockFor).toHaveBeenCalledTimes(1);
  expect(featureBlockFor).toHaveBeenLastCalledWith("clientOfA", KEYS, "Content");
  expect(publishBlogTargets).toHaveBeenCalledTimes(1);
  expect(publishBlogTargets).toHaveBeenLastCalledWith("postA", { wordpress: false, channels: [], drive: "force" }, { userId: "u1" });

  jest.clearAllMocks();
  (featureBlockFor as jest.Mock).mockImplementation(async (clientId: string) => (clientId === "clientOfB" ? "Agency B doesn't have Content turned on" : null));
  expect(await retryBlogDrive("postB")).toEqual({ ok: false, error: "Agency B doesn't have Content turned on" });
  expect(featureBlockFor).toHaveBeenCalledWith("clientOfB", KEYS, "Content");
  expect(featureBlockFor).not.toHaveBeenCalledWith("clientOfA", expect.anything(), expect.anything());
  expect(publishBlogTargets).not.toHaveBeenCalled();
});

it("publishBlogPostTo applies the same gate to the post's own client", async () => {
  expect(await publishBlogPostTo("postB", { wordpress: false, channels: [], drive: true })).toEqual({ ok: false, error: "Agency B doesn't have Content turned on" });
  expect(publishBlogTargets).not.toHaveBeenCalled();
  const t = { wordpress: false, channels: [], drive: true };
  expect(await publishBlogPostTo("postA", t)).toEqual({ ok: true, status: "PUBLISHED" });
  expect(featureBlockFor).toHaveBeenLastCalledWith("clientOfA", KEYS, "Content");
  expect(publishBlogTargets).toHaveBeenCalledWith("postA", t, { userId: "u1" });
});

it("returns the stored plain error when Drive failed", async () => {
  find.mockImplementation(async (args: { select: Record<string, boolean> }) =>
    args.select?.driveError ? { driveError: "This client has no Drive folder yet.", driveDeliveredAt: null } : POSTS.postA
  );
  expect(await retryBlogDrive("postA")).toEqual({ ok: false, error: "This client has no Drive folder yet." });
});
