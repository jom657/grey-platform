jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogVideo: { findUnique: jest.fn(), update: jest.fn(), delete: jest.fn() },
    videoRun: { findUnique: jest.fn() },
    blogPost: { findUnique: jest.fn() },
    videoVersion: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u1" })) }));
jest.mock("@/lib/blog/qa-video", () => ({
  QA_TEMPLATE: "video-editor",
  startPostQaVideo: jest.fn(),
  chooseVersionForPost: jest.fn(),
  settlePendingFinal: jest.fn(async () => undefined),
}));
jest.mock("@/lib/blog/video/job", () => ({
  isStale: jest.fn(() => true),
  startBlogVideo: jest.fn(),
  VideoJobError: class extends Error {},
}));

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getPostQaVideo } from "@/actions/blog-qa-video";
import { getBlogVideo } from "@/actions/blog-video";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => {
  jest.clearAllMocks();
  db.blogPost.findUnique.mockResolvedValue({ wpPostId: null, video: null, videoProject: null });
});

it("rejects clients", async () => {
  (requireAdminOrManager as jest.Mock).mockRejectedValueOnce(new Error("Forbidden"));
  await expect(getPostQaVideo("post1")).rejects.toThrow("Forbidden");
});

it("settles a waiting final before reading", async () => {
  const { settlePendingFinal } = jest.requireMock("@/lib/blog/qa-video");
  const v = await getPostQaVideo("post1");
  expect(settlePendingFinal).toHaveBeenCalledWith("post1");
  expect(v.project).toBeNull();
});

describe("getBlogVideo", () => {
  const row = { status: "RENDERING", template: "story", hashtags: [], thumbDriveFileId: null, wpUrl: null, blogPost: { wpUrl: null } };
  it("an older client-video-pack job still times out", async () => {
    db.blogVideo.findUnique.mockResolvedValue(row);
    expect((await getBlogVideo("post1"))!.status).toBe("FAILED");
  });
  it("a video editor row follows its run, not the old timeout", async () => {
    db.blogVideo.findUnique.mockResolvedValue({ ...row, template: "video-editor" });
    expect((await getBlogVideo("post1"))!.status).toBe("RENDERING");
  });
});
