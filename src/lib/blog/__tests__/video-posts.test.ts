jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { blogVideo: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn(async () => ({})) } },
}));
jest.mock("@/lib/youtube/oauth", () => ({ isYoutubeUploadConfigured: () => true }));
jest.mock("@/lib/meta/graph", () => ({ isMetaConfigured: () => true }));
jest.mock("@/lib/youtube/upload", () => ({
  ...jest.requireActual("@/lib/youtube/upload"),
  loadUploadInputs: jest.fn(),
  uploadBlogVideo: jest.fn(async () => ({ ok: true, url: "https://youtu.be/x", privacy: "private", forcedPrivate: true })),
}));
jest.mock("@/lib/meta/share", () => ({
  ...jest.requireActual("@/lib/meta/share"),
  loadShareInputs: jest.fn(),
  shareReel: jest.fn(async () => ({ ok: true, url: null, processing: false })),
}));
jest.mock("@/lib/blog/qa-video", () => ({ chooseVersionForPost: jest.fn(async () => ({ ok: true, rendering: true })) }));

import prisma from "@/lib/prisma";
import { loadUploadInputs, uploadBlogVideo } from "@/lib/youtube/upload";
import { loadShareInputs, shareReel } from "@/lib/meta/share";
import { chooseVersionForPost } from "@/lib/blog/qa-video";
import { runRememberedVideoPosts, adoptAndPostVideo, videoChannels } from "@/lib/blog/video-posts";

const db = prisma as unknown as { blogVideo: Record<string, jest.Mock> };
const READY = { id: "bv1", status: "READY", driveFileId: "f1", youtubeStatus: null, youtubeClaimedAt: null, youtubeUrl: null, youtubeError: null };

function inputs(o: { video?: typeof READY | null; wpUrl?: string | null; wpConfigured?: boolean; yt?: boolean; meta?: "page" | "ig" | null } = {}) {
  const video = o.video === undefined ? READY : o.video;
  const post = { id: "post1", wpUrl: o.wpUrl ?? null, clientAccountId: "c1" };
  (loadUploadInputs as jest.Mock).mockResolvedValue({
    post,
    video,
    connection: o.yt === false ? null : { id: "y1", lastError: null, channelTitle: "Acme" },
  });
  const meta = o.meta === undefined ? "ig" : o.meta;
  (loadShareInputs as jest.Mock).mockResolvedValue({
    post,
    video: video ? { ...video, shares: [] } : null,
    connection: meta ? { pageId: "p1", igUserId: meta === "ig" ? "ig1" : null, lastError: null, pageName: "Acme Page", igUsername: meta === "ig" ? "acme" : null } : null,
    wpConfigured: o.wpConfigured ?? false,
    shares: { FACEBOOK: null, INSTAGRAM: null },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  db.blogVideo.updateMany.mockResolvedValue({ count: 1 });
});

describe("videoChannels", () => {
  it("names the accounts and says which channels can go", async () => {
    inputs({ meta: "page" });
    const v = await videoChannels("post1", true);
    expect(v?.map((c) => [c.channel, c.state, c.account])).toEqual([
      ["YOUTUBE", "ready", "Acme"],
      ["FACEBOOK", "ready", "Acme Page"],
      ["INSTAGRAM", "fix", null],
    ]);
  });
  it("waits for the live post when WordPress is set up", async () => {
    inputs({ wpConfigured: true });
    expect((await videoChannels("post1", true))?.every((c) => c.state === "after_post")).toBe(true);
  });
});

describe("runRememberedVideoPosts", () => {
  it("posts the remembered channels once and clears them", async () => {
    inputs();
    db.blogVideo.findUnique.mockResolvedValue({ id: "bv1", autoShareChannels: ["YOUTUBE", "INSTAGRAM"], autoShareById: "u1" });
    await runRememberedVideoPosts("post1");
    expect(db.blogVideo.updateMany).toHaveBeenCalledWith({
      where: { id: "bv1", autoShareChannels: { equals: ["YOUTUBE", "INSTAGRAM"] } },
      data: { autoShareChannels: [] },
    });
    expect(uploadBlogVideo).toHaveBeenCalledWith("post1", "u1");
    expect(shareReel).toHaveBeenCalledWith("post1", "INSTAGRAM", "u1");
  });
  it("keeps them while the post isn't live yet", async () => {
    inputs({ wpConfigured: true });
    db.blogVideo.findUnique.mockResolvedValue({ id: "bv1", autoShareChannels: ["YOUTUBE"], autoShareById: "u1" });
    await runRememberedVideoPosts("post1");
    expect(db.blogVideo.updateMany.mock.calls[0][0].data).toEqual({ autoShareChannels: ["YOUTUBE"] });
    expect(uploadBlogVideo).not.toHaveBeenCalled();
  });
  it("posts nothing when another call already took the list", async () => {
    inputs();
    db.blogVideo.findUnique.mockResolvedValue({ id: "bv1", autoShareChannels: ["YOUTUBE"], autoShareById: "u1" });
    db.blogVideo.updateMany.mockResolvedValue({ count: 0 });
    await runRememberedVideoPosts("post1");
    expect(uploadBlogVideo).not.toHaveBeenCalled();
  });
  it("does nothing without a remembered list", async () => {
    db.blogVideo.findUnique.mockResolvedValue({ id: "bv1", autoShareChannels: [], autoShareById: null });
    await runRememberedVideoPosts("post1");
    expect(loadUploadInputs).not.toHaveBeenCalled();
  });
});

describe("adoptAndPostVideo", () => {
  it("makes the final from a draft and remembers the ticked channels for when it lands", async () => {
    inputs({ video: null });
    db.blogVideo.findUnique.mockResolvedValue(null);
    const r = await adoptAndPostVideo("post1", { versionId: "v3", channels: ["YOUTUBE", "FACEBOOK"] }, "u1");
    expect(chooseVersionForPost).toHaveBeenCalledWith("v3", "u1");
    expect(r).toEqual({ ok: true, rendering: true, channels: ["YOUTUBE", "FACEBOOK"], skipped: [] });
    expect(db.blogVideo.update).toHaveBeenCalledWith({
      where: { blogPostId: "post1" },
      data: { autoShareChannels: ["YOUTUBE", "FACEBOOK"], autoShareById: "u1" },
    });
    expect(uploadBlogVideo).not.toHaveBeenCalled();
  });
  it("skips channels that aren't connected", async () => {
    inputs({ meta: null });
    db.blogVideo.findUnique.mockResolvedValue({ status: "READY", videoVersionId: "v3", pendingRunId: null });
    const r = await adoptAndPostVideo("post1", { versionId: "v3", channels: ["YOUTUBE", "FACEBOOK", "TIKTOK"] }, "u1");
    expect(chooseVersionForPost).not.toHaveBeenCalled(); // already the post's video
    expect(r).toMatchObject({ ok: true, rendering: false, channels: ["YOUTUBE"], skipped: ["FACEBOOK"] });
  });
  it("needs a version when the post has no video", async () => {
    db.blogVideo.findUnique.mockResolvedValue(null);
    expect(await adoptAndPostVideo("post1", { versionId: null, channels: ["YOUTUBE"] }, "u1")).toEqual({
      ok: false,
      error: "Choose a version first",
    });
  });
});
