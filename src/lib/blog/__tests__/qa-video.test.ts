jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogPost: { findUnique: jest.fn() },
    videoProject: { findUnique: jest.fn(), create: jest.fn() },
    videoPreset: { findFirst: jest.fn() },
    videoVersion: { findUnique: jest.fn(), findFirst: jest.fn() },
    blogVideo: { findUnique: jest.fn(), findFirst: jest.fn(), upsert: jest.fn(), update: jest.fn(async () => ({})) },
    blogVideoShare: { deleteMany: jest.fn(async () => ({ count: 0 })) },
    clientAccount: { findUnique: jest.fn() },
    videoRun: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/video-editor/run", () => ({
  submitTurn: jest.fn(async () => ({ started: true, runId: "run1" })),
  startRun: jest.fn(async () => "runF"),
  VideoEditorError: class VideoEditorError extends Error {},
}));
jest.mock("@/lib/blog/video-posts", () => ({ runRememberedVideoPosts: jest.fn(async () => undefined) }));
jest.mock("@/lib/video-editor/sources",() => ({ ensureOutputFolder: jest.fn(async () => "out1") }));
jest.mock("@/lib/video-editor/drive-upload", () => ({
  driveFileMeta: jest.fn(async (id: string) => (id === "gone" ? null : { id, parents: [], size: "1000", mimeType: "image/jpeg" })),
}));
jest.mock("@/lib/blog/video/drive", () => ({
  clientDriveRoot: jest.fn(async () => "root1"),
  editedVideosFolders: jest.fn(async () => ({ videos: "vids", thumbnails: "thumbs" })),
  uploadReplace: jest.fn(async (_p: string, name: string) => ({ id: `copy-${name.endsWith(".jpg") ? "thumb" : "video"}`, url: "https://drive/copy" })),
  downloadFile: jest.fn(async () => Buffer.from("bytes")),
}));

import prisma from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { submitTurn, startRun } from "@/lib/video-editor/run";
import { clientDriveRoot, uploadReplace } from "@/lib/blog/video/drive";
import { runRememberedVideoPosts } from "@/lib/blog/video-posts";
import { adoptIfPending, adoptVersion, postPhotoIds, settlePendingFinal, startPostQaVideo, chooseVersionForPost } from "@/lib/blog/qa-video";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const POST = {
  id: "post1",
  title: "Toilet keeps running",
  clientAccountId: "c1",
  wpPostId: null,
  imageDriveFileId: "feat",
  media: [
    { n: 1, kind: "photo", driveFileId: "p1", alt: "a" },
    { n: 2, kind: "graphic", driveFileId: "g1", alt: "b" },
    { n: 3, kind: "video", youtubeId: "y" },
    { n: 4, kind: "photo", driveFileId: "gone", alt: "c" },
  ],
};
const PRESET = { id: "pre1", name: "Blog → Q&A short", aspectRatio: "9:16", targetSeconds: 45, style: null, captionStyle: "bold", music: true };

beforeEach(() => {
  jest.clearAllMocks();
  db.blogPost.findUnique.mockResolvedValue(POST);
  db.videoProject.findUnique.mockResolvedValue(null);
  db.videoProject.create.mockResolvedValue({ id: "proj1" });
  db.videoPreset.findFirst.mockResolvedValue(PRESET);
  db.clientAccount.findUnique.mockResolvedValue({ businessName: "Acme Plumbing" });
});

describe("postPhotoIds", () => {
  it("keeps photo items and the featured image, skips graphics and videos", () => {
    expect(postPhotoIds(POST)).toEqual(["p1", "gone", "feat"]);
  });
});

describe("startPostQaVideo", () => {
  it("refuses a post on WordPress", async () => {
    db.blogPost.findUnique.mockResolvedValue({ ...POST, wpPostId: 9 });
    expect(await startPostQaVideo("post1", "u1")).toEqual({
      ok: false,
      error: "This post is on WordPress already. Use Tools → Video editor for live posts.",
    });
  });
  it("returns the existing project instead of making another", async () => {
    db.videoProject.findUnique.mockResolvedValue({ id: "old" });
    expect(await startPostQaVideo("post1", "u1")).toEqual({ ok: true, projectId: "old" });
    expect(db.videoProject.create).not.toHaveBeenCalled();
  });
  it("returns the existing project on a double click (unique blogPostId)", async () => {
    db.videoProject.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "other" });
    db.videoProject.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "7" }));
    expect(await startPostQaVideo("post1", "u1")).toEqual({ ok: true, projectId: "other" });
  });
  it("errors when the preset is missing", async () => {
    db.videoPreset.findFirst.mockResolvedValue(null);
    expect(await startPostQaVideo("post1", "u1")).toEqual({ ok: false, error: "The Blog → Q&A short preset is missing" });
  });
  it("creates the project from the post and starts the first run", async () => {
    expect(await startPostQaVideo("post1", "u1")).toEqual({ ok: true, projectId: "proj1" });
    const data = db.videoProject.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      title: "Toilet keeps running",
      blogPostId: "post1",
      presetId: "pre1",
      clientAccountId: "c1",
      referenceUrl: null,
      outputDriveFolderId: "out1",
      clientDriveFolderId: "root1",
      settings: { aspectRatio: "9:16", targetSeconds: 45, style: null, captionStyle: "bold", music: true },
    });
    expect(data.sources.create.map((s: { driveFileId: string }) => s.driveFileId)).toEqual(["p1", "feat"]);
    expect(submitTurn).toHaveBeenCalledWith("proj1", { userId: "u1", message: "Make the Q&A short for this blog post." });
  });
});

const VERSION = { id: "v3", projectId: "proj1", number: 3, kind: "FINAL", driveFileId: "out-mp4", thumbDriveFileId: "out-jpg" };
const PROJECT = { id: "proj1", blogPostId: "post1" };

describe("chooseVersionForPost", () => {
  beforeEach(() => {
    db.videoVersion.findUnique.mockResolvedValue({ ...VERSION, project: PROJECT });
    db.videoVersion.findFirst.mockResolvedValue({ id: "v3" });
    db.blogVideo.findUnique.mockResolvedValue(null);
  });
  it("only makes the latest draft final", async () => {
    db.videoVersion.findUnique.mockResolvedValue({ ...VERSION, kind: "DRAFT", project: PROJECT });
    db.videoVersion.findFirst.mockResolvedValue({ id: "v4" });
    expect(await chooseVersionForPost("v3", "u1")).toEqual({
      ok: false,
      error: "Only the latest draft can be made final. Open the video editor to go back to an older one.",
    });
    expect(startRun).not.toHaveBeenCalled();
  });
  it("uses an older FINAL version directly", async () => {
    db.videoVersion.findFirst.mockResolvedValue({ id: "v4" });
    expect(await chooseVersionForPost("v3", "u1")).toEqual({ ok: true, rendering: false });
    expect(db.blogVideo.upsert.mock.calls[0][0].update).toMatchObject({ videoVersionId: "v3", status: "READY" });
  });
  it("refuses once the post is on WordPress", async () => {
    db.blogPost.findUnique.mockResolvedValue({ ...POST, wpPostId: 9 });
    expect(await chooseVersionForPost("v3", "u1")).toEqual({ ok: false, error: "This post is on WordPress already." });
  });
  it("adopts a FINAL version at once and clears the WordPress upload cache", async () => {
    expect(await chooseVersionForPost("v3", "u1")).toEqual({ ok: true, rendering: false });
    expect(startRun).not.toHaveBeenCalled();
    const { create, update } = db.blogVideo.upsert.mock.calls[0][0];
    expect(update).toMatchObject({
      status: "READY",
      template: "video-editor",
      title: "Toilet keeps running",
      driveFileId: "copy-video",
      thumbDriveFileId: "copy-thumb",
      videoVersionId: "v3",
      pendingRunId: null,
      wpMediaId: null,
      wpUrl: null,
      posterWpUrl: null,
    });
    expect(create).toMatchObject({ blogPostId: "post1", clientAccountId: "c1", photoIds: [] });
  });
  it("starts a FINAL render for a draft and remembers the run", async () => {
    db.videoVersion.findUnique.mockResolvedValue({ ...VERSION, kind: "DRAFT", project: PROJECT });
    expect(await chooseVersionForPost("v3", "u1")).toEqual({ ok: true, rendering: true });
    expect(startRun).toHaveBeenCalledWith("proj1", "FINAL", "u1");
    expect(db.blogVideo.upsert.mock.calls[0][0].update).toEqual({ pendingRunId: "runF", error: null });
  });
});

describe("adoptVersion", () => {
  beforeEach(() => db.videoVersion.findUnique.mockResolvedValue({ ...VERSION, project: PROJECT }));
  it("skips when the post went to WordPress meanwhile", async () => {
    db.blogPost.findUnique.mockResolvedValue({ ...POST, wpPostId: 9 });
    await adoptVersion("v3");
    expect(db.blogVideo.upsert).not.toHaveBeenCalled();
  });
  it("uses the editor's own files when the client has no Drive folder", async () => {
    (clientDriveRoot as jest.Mock).mockResolvedValueOnce(null);
    await adoptVersion("v3");
    expect(uploadReplace).not.toHaveBeenCalled();
    expect(db.blogVideo.upsert.mock.calls[0][0].update).toMatchObject({ driveFileId: "out-mp4", thumbDriveFileId: "out-jpg" });
  });
  it("clears an earlier YouTube upload so the new version can go up", async () => {
    await adoptVersion("v3");
    expect(db.blogVideo.upsert.mock.calls[0][0].update).toMatchObject({
      youtubeStatus: null,
      youtubeVideoId: null,
      youtubeUrl: null,
      youtubePrivacy: null,
      youtubeError: null,
      youtubeClaimedAt: null,
      youtubeUploadedAt: null,
      youtubeUploadedById: null,
    });
  });
  it("resets the Reel shares so the new version can be shared again", async () => {
    await adoptVersion("v3");
    expect(db.blogVideoShare.deleteMany).toHaveBeenCalledWith({ where: { blogVideo: { blogPostId: POST.id } } });
  });
});

describe("adoptIfPending", () => {
  it("does nothing for a run nobody asked for", async () => {
    db.blogVideo.findFirst.mockResolvedValue(null);
    await adoptIfPending("runX", "v3");
    expect(db.blogVideo.upsert).not.toHaveBeenCalled();
  });
  it("records a failed copy and stops waiting", async () => {
    db.blogVideo.findFirst.mockResolvedValue({ id: "bv1" });
    db.videoVersion.findUnique.mockResolvedValue({ ...VERSION, project: PROJECT });
    (uploadReplace as jest.Mock).mockRejectedValueOnce(new Error("Drive quota"));
    await adoptIfPending("runF", "v3");
    expect(db.blogVideo.update).toHaveBeenCalledWith({
      where: { id: "bv1" },
      data: {
        pendingRunId: null,
        status: "FAILED",
        error: "Couldn't save the final as the post's video: Drive quota",
        autoShareChannels: [],
        autoShareById: null,
      },
    });
    expect(runRememberedVideoPosts).not.toHaveBeenCalled();
  });
  it("adopts the version from the awaited run, then posts where the team asked", async () => {
    db.blogVideo.findFirst.mockResolvedValue({ id: "bv1", blogPostId: "post1" });
    db.videoVersion.findUnique.mockResolvedValue({ ...VERSION, project: PROJECT });
    await adoptIfPending("runF", "v3");
    expect(db.blogVideo.upsert).toHaveBeenCalled();
    expect(runRememberedVideoPosts).toHaveBeenCalledWith("post1");
  });
});

describe("review fixes", () => {
  beforeEach(() => db.videoVersion.findUnique.mockResolvedValue({ ...VERSION, project: PROJECT }));
  it("a failed copy with no earlier video marks the row FAILED, not stuck RENDERING", async () => {
    db.blogVideo.findFirst.mockResolvedValue({ id: "bv1", driveFileId: null });
    (uploadReplace as jest.Mock).mockRejectedValueOnce(new Error("Drive quota"));
    await adoptIfPending("runF", "v3");
    expect(db.blogVideo.update.mock.calls[0][0].data.status).toBe("FAILED");
  });
  it("a failed copy keeps an earlier video READY", async () => {
    db.blogVideo.findFirst.mockResolvedValue({ id: "bv1", driveFileId: "old" });
    (uploadReplace as jest.Mock).mockRejectedValueOnce(new Error("x"));
    await adoptIfPending("runF", "v3");
    expect(db.blogVideo.update.mock.calls[0][0].data.status).toBe("READY");
  });
  it("skipping because the post went live clears the wait", async () => {
    db.blogPost.findUnique.mockResolvedValue({ ...POST, wpPostId: 9 });
    db.blogVideo.findFirst.mockResolvedValue({ id: "bv1", driveFileId: null });
    await adoptIfPending("runF", "v3");
    expect(db.blogVideo.upsert).not.toHaveBeenCalled();
    expect(db.blogVideo.update.mock.calls[0][0].data).toMatchObject({ pendingRunId: null, status: "FAILED" });
  });
  it("a publish during the Drive copy wins: no write", async () => {
    db.blogPost.findUnique.mockResolvedValueOnce(POST).mockResolvedValueOnce({ wpPostId: 9 });
    db.blogVideo.findFirst.mockResolvedValue({ id: "bv1", driveFileId: "old" });
    await adoptIfPending("runF", "v3");
    expect(db.blogVideo.upsert).not.toHaveBeenCalled();
  });
  it("settles a final that finished while nobody adopted it (restart)", async () => {
    db.blogVideo.findUnique.mockResolvedValue({ id: "bv1", pendingRunId: "runF", driveFileId: null });
    db.blogVideo.findFirst.mockResolvedValue({ id: "bv1", driveFileId: null });
    db.videoRun.findUnique.mockResolvedValue({ status: "DONE" });
    db.videoVersion.findFirst.mockResolvedValue({ id: "v3" });
    await settlePendingFinal("post1");
    expect(db.blogVideo.upsert).toHaveBeenCalled();
  });
  it("a failed final run stops the wait and keeps an earlier video", async () => {
    db.blogVideo.findUnique.mockResolvedValue({ id: "bv1", pendingRunId: "runF", driveFileId: "old" });
    db.videoRun.findUnique.mockResolvedValue({ status: "FAILED" });
    await settlePendingFinal("post1");
    expect(db.blogVideo.update).toHaveBeenCalledWith({
      where: { id: "bv1" },
      data: {
        pendingRunId: null,
        status: "READY",
        error: "The final render failed. Try Use this version again.",
        autoShareChannels: [],
        autoShareById: null,
      },
    });
  });
  it("a running final keeps waiting", async () => {
    db.blogVideo.findUnique.mockResolvedValue({ id: "bv1", pendingRunId: "runF", driveFileId: null });
    db.videoRun.findUnique.mockResolvedValue({ status: "RUNNING" });
    await settlePendingFinal("post1");
    expect(db.blogVideo.update).not.toHaveBeenCalled();
  });
});
