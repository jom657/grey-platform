jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogPost: { findUnique: jest.fn() },
    blogAutomationConfig: { findUnique: jest.fn() },
    blogVideoShare: { createMany: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
  },
}));
jest.mock("@/lib/meta/connection", () => ({
  getMetaConnection: jest.fn(),
  markMetaBroken: jest.fn(),
  decryptPageToken: jest.fn(() => "pt"),
}));
jest.mock("@/lib/meta/public-media", () => ({ publicMediaUrl: jest.fn(() => "https://app.test/m/tok") }));
jest.mock("@/lib/meta/reels", () => ({
  publishFacebookReel: jest.fn(),
  facebookReelPublished: jest.fn(async () => false),
  reelUrl: jest.requireActual("@/lib/meta/reels").reelUrl,
}));
jest.mock("@/lib/meta/instagram", () => ({
  createIgContainer: jest.fn(),
  waitForIgContainer: jest.fn(),
  publishIgContainer: jest.fn(),
}));
jest.mock("@/lib/blog/template/map", () => ({ localMapFor: jest.fn(async () => null) }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));

import prisma from "@/lib/prisma";
import { getMetaConnection, markMetaBroken } from "@/lib/meta/connection";
import { facebookReelPublished, publishFacebookReel } from "@/lib/meta/reels";
import { createIgContainer, publishIgContainer, waitForIgContainer } from "@/lib/meta/instagram";
import { MetaError, META_BROKEN, META_LIMIT_MESSAGE } from "@/lib/meta/errors";
import { reconcileInstagramShares, shareGate, shareReel } from "@/lib/meta/share";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const now = new Date("2026-11-04T10:00:00Z");
const conn = { id: "m1", pageId: "p1", pageName: "Acme", pageTokenEnc: "enc", igUserId: "ig1", igUsername: "acme", lastError: null };
const post = (shares: unknown[] = []) => ({
  id: "post1",
  title: "Sewer smell",
  metaDescription: "Why it smells.",
  wpUrl: "https://acme.com/p",
  localArea: null,
  clientAccountId: "c1",
  clientAccount: { businessName: "Acme Plumbing", phone: "(813) 555-0100", address: "1 Main St, Tampa, FL 33602" },
  video: { id: "v1", status: "READY", driveFileId: "d1", caption: "Three reasons.", hashtags: ["#plumbing"], shares },
});

beforeEach(() => {
  jest.clearAllMocks();
  db.blogPost.findUnique.mockResolvedValue(post());
  db.blogAutomationConfig.findUnique.mockResolvedValue({ wpSiteUrl: "https://acme.com", wpUsername: "u", wpAppPasswordEnc: "x" });
  db.blogVideoShare.createMany.mockResolvedValue({ count: 1 });
  db.blogVideoShare.updateMany.mockResolvedValue({ count: 1 });
  db.blogVideoShare.update.mockResolvedValue({});
  (getMetaConnection as jest.Mock).mockResolvedValue(conn);
});

describe("shareGate", () => {
  const ok = { hasVideo: true, connection: { pageId: "p1", igUserId: "ig1", lastError: null }, wpConfigured: true, wpUrl: "https://x", share: null };
  const reason = (ch: "FACEBOOK" | "INSTAGRAM", over: Partial<typeof ok> | Record<string, unknown>) => {
    const r = shareGate(ch, { ...ok, ...over } as typeof ok, now);
    return r.ok ? "OK" : r.reason;
  };
  it.each([
    ["no video", "FACEBOOK", { hasVideo: false }, "NO_VIDEO"],
    ["shared", "FACEBOOK", { share: { status: "SHARED", claimedAt: null } }, "SHARED"],
    ["processing", "INSTAGRAM", { share: { status: "PROCESSING", claimedAt: now } }, "PROCESSING"],
    ["fresh sharing", "FACEBOOK", { share: { status: "SHARING", claimedAt: new Date(now.getTime() - 60_000) } }, "SHARING"],
    ["stale sharing", "FACEBOOK", { share: { status: "SHARING", claimedAt: new Date(now.getTime() - 31 * 60_000) } }, "OK"],
    ["no connection", "FACEBOOK", { connection: null }, "NOT_CONNECTED"],
    ["page not picked", "FACEBOOK", { connection: { pageId: null, igUserId: null, lastError: null } }, "PICK_PAGE"],
    ["broken", "FACEBOOK", { connection: { pageId: "p1", igUserId: "ig1", lastError: META_BROKEN } }, "BROKEN"],
    ["no instagram (IG)", "INSTAGRAM", { connection: { pageId: "p1", igUserId: null, lastError: null } }, "NO_INSTAGRAM"],
    ["no instagram (FB fine)", "FACEBOOK", { connection: { pageId: "p1", igUserId: null, lastError: null } }, "OK"],
    ["waiting for WordPress", "FACEBOOK", { wpUrl: null }, "WAIT_WORDPRESS"],
    ["no WordPress set up", "FACEBOOK", { wpConfigured: false, wpUrl: null }, "OK"],
    ["failed can retry", "FACEBOOK", { share: { status: "FAILED", claimedAt: null } }, "OK"],
  ])("%s", (_n, ch, over, want) => {
    expect(reason(ch as "FACEBOOK" | "INSTAGRAM", over)).toBe(want);
  });
});

describe("shareReel", () => {
  it("refuses a second concurrent click", async () => {
    db.blogVideoShare.updateMany.mockResolvedValue({ count: 0 });
    await expect(shareReel("post1", "FACEBOOK", "u1")).resolves.toEqual({ ok: false, error: "Already sharing or shared" });
    expect(publishFacebookReel).not.toHaveBeenCalled();
  });

  it("shares to Facebook and stores SHARED with the url", async () => {
    (publishFacebookReel as jest.Mock).mockResolvedValue({ videoId: "vid1", url: "https://www.facebook.com/reel/vid1" });
    await expect(shareReel("post1", "FACEBOOK", "u1")).resolves.toEqual({ ok: true, url: "https://www.facebook.com/reel/vid1", processing: false });
    const call = (publishFacebookReel as jest.Mock).mock.calls[0][0];
    expect(call).toMatchObject({ pageId: "p1", pageToken: "pt", videoUrl: "https://app.test/m/tok" });
    expect(call.description).toContain("Read the full guide: https://acme.com/p");
    expect(db.blogVideoShare.update).toHaveBeenLastCalledWith({
      where: { blogVideoId_channel: { blogVideoId: "v1", channel: "FACEBOOK" } },
      data: expect.objectContaining({ status: "SHARED", externalId: "vid1", url: "https://www.facebook.com/reel/vid1", sharedById: "u1", error: null }),
    });
  });

  it("stores PROCESSING and the container id while Instagram is still working", async () => {
    (createIgContainer as jest.Mock).mockResolvedValue("c1");
    (waitForIgContainer as jest.Mock).mockResolvedValue("IN_PROGRESS");
    await expect(shareReel("post1", "INSTAGRAM", "u1")).resolves.toEqual({ ok: true, url: null, processing: true });
    const params = (createIgContainer as jest.Mock).mock.calls[0][0].params;
    expect(params).toMatchObject({ media_type: "REELS", video_url: "https://app.test/m/tok", share_to_feed: "true" });
    expect(params.caption).not.toMatch(/https?:\/\//);
    const datas = db.blogVideoShare.update.mock.calls.map((c) => c[0].data);
    expect(datas).toContainEqual(expect.objectContaining({ containerId: "c1" }));
    expect(datas[datas.length - 1]).toMatchObject({ status: "PROCESSING" });
    expect(publishIgContainer).not.toHaveBeenCalled();
  });

  it("publishes to Instagram once the container is finished", async () => {
    (createIgContainer as jest.Mock).mockResolvedValue("c1");
    (waitForIgContainer as jest.Mock).mockResolvedValue("FINISHED");
    (publishIgContainer as jest.Mock).mockResolvedValue({ mediaId: "m9", url: "https://instagram.com/reel/x" });
    await expect(shareReel("post1", "INSTAGRAM", "u1")).resolves.toEqual({ ok: true, url: "https://instagram.com/reel/x", processing: false });
  });

  it("190 marks the connection broken and fails the row", async () => {
    (publishFacebookReel as jest.Mock).mockRejectedValue(new MetaError("AUTH", 190, META_BROKEN));
    await expect(shareReel("post1", "FACEBOOK", "u1")).resolves.toEqual({ ok: false, error: META_BROKEN });
    expect(markMetaBroken).toHaveBeenCalledWith("m1");
    expect(db.blogVideoShare.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", error: META_BROKEN }) })
    );
  });

  it("613 fails with the limit message", async () => {
    (publishFacebookReel as jest.Mock).mockRejectedValue(new MetaError("LIMIT", 613, META_LIMIT_MESSAGE));
    await expect(shareReel("post1", "FACEBOOK", "u1")).resolves.toEqual({ ok: false, error: META_LIMIT_MESSAGE });
    expect(markMetaBroken).not.toHaveBeenCalled();
  });

  it("the claim keeps the earlier container / video id so a retry can check them", async () => {
    (publishFacebookReel as jest.Mock).mockResolvedValue({ videoId: "vid1", url: "u" });
    await shareReel("post1", "FACEBOOK", "u1");
    const data = db.blogVideoShare.updateMany.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("containerId");
    expect(data).not.toHaveProperty("externalId");
  });

  it("records the Facebook video id as soon as the upload starts", async () => {
    (publishFacebookReel as jest.Mock).mockImplementation(async (p: { onStarted: (id: string) => Promise<void> }) => {
      await p.onStarted("vid1");
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });
    const r = await shareReel("post1", "FACEBOOK", "u1");
    expect(r.ok).toBe(false);
    const datas = db.blogVideoShare.update.mock.calls.map((c) => c[0].data);
    expect(datas).toContainEqual({ externalId: "vid1" });
    expect(datas[datas.length - 1]).toMatchObject({ status: "FAILED" });
  });

  it("a Facebook retry whose earlier Reel already went live marks it SHARED without a new upload", async () => {
    db.blogPost.findUnique.mockResolvedValue(post([{ id: "s1", channel: "FACEBOOK", status: "FAILED", externalId: "vid0", containerId: null, claimedAt: null }]));
    (facebookReelPublished as jest.Mock).mockResolvedValueOnce(true);
    await expect(shareReel("post1", "FACEBOOK", "u1")).resolves.toEqual({ ok: true, url: "https://www.facebook.com/reel/vid0", processing: false });
    expect(facebookReelPublished).toHaveBeenCalledWith("vid0", "pt");
    expect(publishFacebookReel).not.toHaveBeenCalled();
  });

  it("an Instagram retry whose earlier container already published marks it SHARED without a new container", async () => {
    db.blogPost.findUnique.mockResolvedValue(post([{ id: "s1", channel: "INSTAGRAM", status: "FAILED", externalId: null, containerId: "c0", claimedAt: null }]));
    (waitForIgContainer as jest.Mock).mockResolvedValueOnce("PUBLISHED");
    const r = await shareReel("post1", "INSTAGRAM", "u1");
    expect(r).toMatchObject({ ok: true, processing: false });
    expect(createIgContainer).not.toHaveBeenCalled();
    expect(publishIgContainer).not.toHaveBeenCalled();
    expect(db.blogVideoShare.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "SHARED" }) }));
  });

  it("an Instagram retry publishes an earlier finished container instead of making a new one", async () => {
    db.blogPost.findUnique.mockResolvedValue(post([{ id: "s1", channel: "INSTAGRAM", status: "FAILED", externalId: null, containerId: "c0", claimedAt: null }]));
    (waitForIgContainer as jest.Mock).mockResolvedValueOnce("FINISHED");
    (publishIgContainer as jest.Mock).mockResolvedValue({ mediaId: "m9", url: "https://instagram.com/reel/x" });
    await shareReel("post1", "INSTAGRAM", "u1");
    expect(createIgContainer).not.toHaveBeenCalled();
    expect(publishIgContainer).toHaveBeenCalledWith("ig1", "pt", "c0");
  });

  it("an Instagram retry makes a new container when the earlier one failed", async () => {
    db.blogPost.findUnique.mockResolvedValue(post([{ id: "s1", channel: "INSTAGRAM", status: "FAILED", externalId: null, containerId: "c0", claimedAt: null }]));
    (waitForIgContainer as jest.Mock)
      .mockRejectedValueOnce(new MetaError("OTHER", null, "Instagram couldn't process this file"))
      .mockResolvedValueOnce("FINISHED");
    (createIgContainer as jest.Mock).mockResolvedValue("c1");
    (publishIgContainer as jest.Mock).mockResolvedValue({ mediaId: "m9", url: "u" });
    await shareReel("post1", "INSTAGRAM", "u1");
    expect(createIgContainer).toHaveBeenCalledTimes(1);
    expect(publishIgContainer).toHaveBeenCalledWith("ig1", "pt", "c1");
  });

  it("gate failure never claims", async () => {
    (getMetaConnection as jest.Mock).mockResolvedValue({ ...conn, igUserId: null });
    const r = await shareReel("post1", "INSTAGRAM", "u1");
    expect(r.ok).toBe(false);
    expect(db.blogVideoShare.updateMany).not.toHaveBeenCalled();
  });
});

describe("reconcileInstagramShares", () => {
  const processing = { id: "s1", channel: "INSTAGRAM", status: "PROCESSING", containerId: "c1", claimedAt: now };
  beforeEach(() => db.blogPost.findUnique.mockResolvedValue(post([processing])));

  it("publishes a finished container once", async () => {
    (waitForIgContainer as jest.Mock).mockResolvedValue("FINISHED");
    (publishIgContainer as jest.Mock).mockResolvedValue({ mediaId: "m9", url: "https://instagram.com/reel/x" });
    await reconcileInstagramShares("post1");
    expect(db.blogVideoShare.updateMany.mock.calls[0][0].where).toEqual({ id: "s1", status: "PROCESSING" });
    expect((waitForIgContainer as jest.Mock).mock.calls[0][2]).toEqual({ timeoutMs: 0 });
    expect(publishIgContainer).toHaveBeenCalledTimes(1);
    expect(db.blogVideoShare.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "SHARED" }) }));
  });

  it("does nothing when another load already claimed it", async () => {
    db.blogVideoShare.updateMany.mockResolvedValue({ count: 0 });
    await reconcileInstagramShares("post1");
    expect(waitForIgContainer).not.toHaveBeenCalled();
    expect(publishIgContainer).not.toHaveBeenCalled();
  });

  it("goes back to PROCESSING while still in progress", async () => {
    (waitForIgContainer as jest.Mock).mockResolvedValue("IN_PROGRESS");
    await reconcileInstagramShares("post1");
    expect(db.blogVideoShare.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "PROCESSING" }) }));
  });
});
