jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogPost: { findUnique: jest.fn() },
    blogVideo: { updateMany: jest.fn(), update: jest.fn() },
    blogAutomationConfig: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/youtube/connection", () => ({
  getConnection: jest.fn(),
  markConnectionBroken: jest.fn(),
  BROKEN_CONNECTION: "Reconnect YouTube",
}));
jest.mock("@/lib/youtube/oauth", () => {
  class YoutubeAuthError extends Error {
    constructor(
      public code: string,
      message: string
    ) {
      super(message);
    }
  }
  return { getAccessToken: jest.fn(), forgetAccessToken: jest.fn(), YoutubeAuthError };
});
jest.mock("@/lib/blog/video/drive", () => ({ downloadFile: jest.fn() }));
jest.mock("@/lib/blog/template/map", () => ({ localMapFor: jest.fn() }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));

import prisma from "@/lib/prisma";
import { getConnection, markConnectionBroken } from "@/lib/youtube/connection";
import { forgetAccessToken, getAccessToken, YoutubeAuthError } from "@/lib/youtube/oauth";
import { downloadFile } from "@/lib/blog/video/drive";
import { localMapFor } from "@/lib/blog/template/map";
import {
  cityStateFromAddress,
  STALE_UPLOAD_MS,
  uploadBlogVideo,
  uploadGate,
  QUOTA_MESSAGE,
  SIGNIN_REJECTED_MESSAGE,
} from "@/lib/youtube/upload";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;

const post = {
  id: "p1",
  title: "Sewer Smell Fixes",
  metaDescription: "Why your drain smells.",
  wpUrl: "https://acme.com/sewer-smell",
  localArea: null,
  clientAccountId: "c1",
  clientAccount: { businessName: "Acme Plumbing", phone: "(813) 555-0100", address: "1 Main St, Tampa, FL 33602" },
  video: {
    id: "v1",
    status: "READY",
    driveFileId: "drive1",
    title: "Why does my drain smell?",
    caption: "Three reasons.",
    hashtags: ["#plumbing"],
    youtubeStatus: null,
    youtubeClaimedAt: null,
  },
};
const conn = { id: "yc1", channelTitle: "Acme", refreshTokenEnc: "enc", lastError: null };
const res = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  ok: status < 300,
  status,
  headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
  json: async () => body,
  text: async () => JSON.stringify(body),
});

beforeEach(() => {
  jest.clearAllMocks();
  db.blogPost.findUnique.mockResolvedValue(post);
  db.blogAutomationConfig.findUnique.mockResolvedValue({ wpSiteUrl: "https://acme.com", wpUsername: "u", wpAppPasswordEnc: "x" });
  db.blogVideo.updateMany.mockResolvedValue({ count: 1 });
  (getConnection as jest.Mock).mockResolvedValue(conn);
  (getAccessToken as jest.Mock).mockResolvedValue("tok");
  (downloadFile as jest.Mock).mockResolvedValue(Buffer.from("mp4bytes"));
  (localMapFor as jest.Mock).mockResolvedValue({ embedUrl: null, mapsUri: "https://maps.google.com/?cid=1" });
});

const gateBase = {
  hasVideo: true,
  connection: { lastError: null },
  wpConfigured: true,
  wpUrl: "https://acme.com/p",
  youtubeStatus: null,
  claimedAt: null,
};

describe("uploadGate", () => {
  const now = new Date("2026-10-30T12:00:00Z");
  it("is ok when everything is ready", () => expect(uploadGate(gateBase, now)).toEqual({ ok: true }));
  it("needs a video", () => expect(uploadGate({ ...gateBase, hasVideo: false }, now)).toEqual({ ok: false, reason: "NO_VIDEO" }));
  it("needs a connection", () => expect(uploadGate({ ...gateBase, connection: null }, now)).toEqual({ ok: false, reason: "NOT_CONNECTED" }));
  it("flags a broken connection", () =>
    expect(uploadGate({ ...gateBase, connection: { lastError: "Reconnect YouTube" } }, now)).toEqual({ ok: false, reason: "BROKEN" }));
  it("waits for WordPress only when WordPress is set up", () => {
    expect(uploadGate({ ...gateBase, wpUrl: null }, now)).toEqual({ ok: false, reason: "WAIT_WORDPRESS" });
    expect(uploadGate({ ...gateBase, wpUrl: null, wpConfigured: false }, now)).toEqual({ ok: true });
  });
  it("refuses an uploaded video", () =>
    expect(uploadGate({ ...gateBase, youtubeStatus: "UPLOADED" }, now)).toEqual({ ok: false, reason: "UPLOADED" }));
  it("treats a stale upload as retryable", () => {
    const fresh = new Date(now.getTime() - 5 * 60 * 1000);
    const stale = new Date(now.getTime() - STALE_UPLOAD_MS - 60 * 1000);
    expect(uploadGate({ ...gateBase, youtubeStatus: "UPLOADING", claimedAt: fresh }, now)).toEqual({ ok: false, reason: "UPLOADING" });
    expect(uploadGate({ ...gateBase, youtubeStatus: "UPLOADING", claimedAt: stale }, now)).toEqual({ ok: true });
  });
});

describe("cityStateFromAddress", () => {
  it("reads 'City, ST 12345'", () => expect(cityStateFromAddress("1 Main St, Tampa, FL 33602")).toBe("Tampa, FL"));
  it("returns null when it can't tell", () => {
    expect(cityStateFromAddress(null)).toBeNull();
    expect(cityStateFromAddress("somewhere")).toBeNull();
  });
});

describe("uploadBlogVideo", () => {
  const okUpload = () => {
    fetchMock
      .mockResolvedValueOnce(res(200, {}, { location: "https://upload.example/session1" }))
      .mockResolvedValueOnce(res(200, { id: "abc", status: { privacyStatus: "public" } }));
  };

  it("claims before uploading and refuses a second call", async () => {
    db.blogVideo.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await uploadBlogVideo("p1", "u1")).toEqual({ ok: false, error: "Already uploading or uploaded" });
    expect(fetchMock).not.toHaveBeenCalled();
    const claim = db.blogVideo.updateMany.mock.calls[0][0];
    expect(claim.data).toMatchObject({ youtubeStatus: "UPLOADING" });
    expect(claim.data.youtubeClaimedAt).toBeInstanceOf(Date);
    expect(JSON.stringify(claim.where)).toContain("FAILED");
  });

  it("sends a resumable upload and stores the result", async () => {
    okUpload();
    const r = await uploadBlogVideo("p1", "u1");
    expect(r).toEqual({ ok: true, url: "https://youtube.com/shorts/abc", privacy: "public", forcedPrivate: false });

    const [initUrl, init] = fetchMock.mock.calls[0];
    expect(initUrl).toBe("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status");
    expect(init.method).toBe("POST");
    expect(init.headers["X-Upload-Content-Type"]).toBe("video/mp4");
    expect(init.headers["X-Upload-Content-Length"]).toBe(String(Buffer.from("mp4bytes").length));
    const body = JSON.parse(init.body);
    expect(body.snippet).toMatchObject({ categoryId: "26", defaultLanguage: "en", title: "Why does my drain smell? #Shorts" });
    expect(body.snippet.description).toContain("Read the full guide: https://acme.com/sewer-smell");
    expect(body.snippet.description).toContain("Find us on Google: https://maps.google.com/?cid=1");
    expect(body.snippet.description).toContain("Tampa, FL");
    expect(body.status).toEqual({ privacyStatus: "public", selfDeclaredMadeForKids: false, embeddable: true });

    const [putUrl, put] = fetchMock.mock.calls[1];
    expect(putUrl).toBe("https://upload.example/session1");
    expect(put.method).toBe("PUT");

    const saved = db.blogVideo.update.mock.calls.at(-1)![0].data;
    expect(saved).toMatchObject({
      youtubeStatus: "UPLOADED",
      youtubeVideoId: "abc",
      youtubeUrl: "https://youtube.com/shorts/abc",
      youtubePrivacy: "public",
      youtubeError: null,
      youtubeUploadedById: "u1",
    });
  });

  it("sends the Drive buffer as is (no second copy in memory)", async () => {
    const buf = Buffer.from("mp4bytes");
    (downloadFile as jest.Mock).mockResolvedValueOnce(buf);
    okUpload();
    await uploadBlogVideo("p1", "u1");
    expect(fetchMock.mock.calls[1][1].body).toBe(buf);
  });

  it("can reclaim an UPLOADING row that has no claim time", async () => {
    okUpload();
    await uploadBlogVideo("p1", "u1");
    expect(db.blogVideo.updateMany.mock.calls[0][0].where.OR).toContainEqual({ youtubeStatus: "UPLOADING", youtubeClaimedAt: null });
  });

  it("drops the cached token and asks to retry or reconnect on a 401", async () => {
    fetchMock.mockResolvedValueOnce(res(401, { error: { message: "Invalid Credentials" } }));
    const r = await uploadBlogVideo("p1", "u1");
    expect(r).toEqual({ ok: false, error: SIGNIN_REJECTED_MESSAGE });
    expect(forgetAccessToken).toHaveBeenCalledWith("yc1");
  });

  it("puts a timeout on every Google call so a hung upload can't outlive the stale window", async () => {
    okUpload();
    await uploadBlogVideo("p1", "u1");
    for (const [, init] of fetchMock.mock.calls) expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("reports a forced-private upload", async () => {
    fetchMock
      .mockResolvedValueOnce(res(200, {}, { location: "https://upload.example/s" }))
      .mockResolvedValueOnce(res(200, { id: "abc", status: { privacyStatus: "private" } }));
    expect(await uploadBlogVideo("p1", "u1")).toMatchObject({ ok: true, privacy: "private", forcedPrivate: true });
  });

  it("maps the daily quota", async () => {
    fetchMock.mockResolvedValueOnce(res(403, { error: { errors: [{ reason: "quotaExceeded" }] } }));
    expect(await uploadBlogVideo("p1", "u1")).toEqual({ ok: false, error: QUOTA_MESSAGE });
    expect(QUOTA_MESSAGE).toBe("YouTube's daily upload limit is used up. Try again tomorrow.");
    expect(db.blogVideo.update.mock.calls.at(-1)![0].data).toMatchObject({ youtubeStatus: "FAILED", youtubeError: QUOTA_MESSAGE });
  });

  it("marks the connection broken on invalid_grant", async () => {
    (getAccessToken as jest.Mock).mockRejectedValueOnce(new YoutubeAuthError("INVALID_GRANT", "Reconnect YouTube"));
    expect(await uploadBlogVideo("p1", "u1")).toEqual({ ok: false, error: "Reconnect YouTube" });
    expect(markConnectionBroken).toHaveBeenCalledWith("yc1");
    expect(db.blogVideo.update.mock.calls.at(-1)![0].data).toMatchObject({ youtubeStatus: "FAILED" });
  });

  it("never leaves the row uploading on other failures", async () => {
    fetchMock
      .mockResolvedValueOnce(res(200, {}, { location: "https://upload.example/s" }))
      .mockResolvedValueOnce(res(500, { error: { message: "backend" } }));
    const r = await uploadBlogVideo("p1", "u1");
    expect(r.ok).toBe(false);
    expect(db.blogVideo.update.mock.calls.at(-1)![0].data).toMatchObject({ youtubeStatus: "FAILED" });
  });

  it("refuses when the gate says no, without claiming", async () => {
    (getConnection as jest.Mock).mockResolvedValueOnce(null);
    expect(await uploadBlogVideo("p1", "u1")).toMatchObject({ ok: false });
    expect(db.blogVideo.updateMany).not.toHaveBeenCalled();
  });
});
