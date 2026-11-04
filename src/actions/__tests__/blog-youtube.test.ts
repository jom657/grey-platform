jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogAutomationConfig: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u1", role: "MANAGER" })) }));
jest.mock("@/lib/youtube/connection", () => ({
  getConnection: jest.fn(),
  deleteConnection: jest.fn(),
  channelMatchesSetting: jest.requireActual("@/lib/youtube/connection").channelMatchesSetting,
  BROKEN_CONNECTION: "Reconnect YouTube",
}));
jest.mock("@/lib/youtube/oauth", () => ({ isYoutubeUploadConfigured: jest.fn(() => true) }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/youtube/upload", () => ({
  uploadBlogVideo: jest.fn(async () => ({ ok: true, url: "https://youtube.com/shorts/abc", privacy: "public", forcedPrivate: false })),
  loadUploadInputs: jest.fn(),
  buildMetaFor: jest.fn(async () => ({ title: "T #Shorts", description: "D", tags: [] })),
}));

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getConnection, deleteConnection } from "@/lib/youtube/connection";
import { loadUploadInputs, uploadBlogVideo } from "@/lib/youtube/upload";
import { disconnectYoutube, getPostYoutube, getYoutubeConnection, uploadPostToYoutube } from "@/actions/blog-youtube";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const conn = {
  id: "yc1",
  clientAccountId: "c1",
  channelId: `UC${"a".repeat(22)}`,
  channelTitle: "Acme",
  channelThumb: null,
  channelHandle: "@acme",
  refreshTokenEnc: "SECRET-ENC-TOKEN",
  lastError: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  db.blogAutomationConfig.findUnique.mockResolvedValue({ youtubeChannel: "@acme" });
});

describe("getYoutubeConnection", () => {
  it("never returns the token", async () => {
    (getConnection as jest.Mock).mockResolvedValue(conn);
    const r = await getYoutubeConnection("c1");
    expect(JSON.stringify(r)).not.toContain("SECRET-ENC-TOKEN");
    expect(r).toMatchObject({ connected: true, channelTitle: "Acme", broken: false, matchesSetting: true });
  });
  it("flags a broken connection and a different channel", async () => {
    (getConnection as jest.Mock).mockResolvedValue({ ...conn, lastError: "Reconnect YouTube" });
    db.blogAutomationConfig.findUnique.mockResolvedValue({ youtubeChannel: "@other" });
    expect(await getYoutubeConnection("c1")).toMatchObject({ broken: true, matchesSetting: false });
  });
  it("says not connected", async () => {
    (getConnection as jest.Mock).mockResolvedValue(null);
    expect(await getYoutubeConnection("c1")).toEqual({ configured: true, connected: false });
  });
});

describe("disconnectYoutube", () => {
  it("lets members disconnect", async () => {
    (requireAdminOrManager as jest.Mock).mockResolvedValueOnce({ userId: "u2", role: "MEMBER" });
    expect(await disconnectYoutube("c1")).toEqual({ ok: true });
    expect(deleteConnection).toHaveBeenCalledWith("c1");
  });
  it("rejects clients", async () => {
    (requireAdminOrManager as jest.Mock).mockRejectedValueOnce(new Error("Forbidden"));
    await expect(disconnectYoutube("c1")).rejects.toThrow("Forbidden");
    expect(deleteConnection).not.toHaveBeenCalled();
  });
  it("deletes for managers", async () => {
    expect(await disconnectYoutube("c1")).toEqual({ ok: true });
    expect(deleteConnection).toHaveBeenCalledWith("c1");
  });
});

describe("upload actions", () => {
  it("rejects clients before uploading", async () => {
    (requireAdminOrManager as jest.Mock).mockRejectedValueOnce(new Error("Forbidden"));
    await expect(uploadPostToYoutube("p1")).rejects.toThrow("Forbidden");
    expect(uploadBlogVideo).not.toHaveBeenCalled();
  });
  it("uploads as the signed-in member", async () => {
    (requireAdminOrManager as jest.Mock).mockResolvedValueOnce({ userId: "u3", role: "MEMBER" });
    expect(await uploadPostToYoutube("p1")).toMatchObject({ ok: true });
    expect(uploadBlogVideo).toHaveBeenCalledWith("p1", "u3");
  });
  it("returns the gate, a preview and no token", async () => {
    (loadUploadInputs as jest.Mock).mockResolvedValue({
      post: { id: "p1" },
      video: { youtubeStatus: null, youtubeUrl: null, youtubePrivacy: null, youtubeError: null, youtubeUploadedAt: null },
      connection: conn,
      gate: { ok: true },
    });
    const r = await getPostYoutube("p1");
    expect(r).toMatchObject({ gate: { ok: true }, channelTitle: "Acme", preview: { title: "T #Shorts", description: "D" } });
    expect(JSON.stringify(r)).not.toContain("SECRET-ENC-TOKEN");
  });
  it("hides an old Reconnect error once the connection works again", async () => {
    (loadUploadInputs as jest.Mock).mockResolvedValue({
      post: { id: "p1" },
      video: { youtubeStatus: "FAILED", youtubeUrl: null, youtubePrivacy: null, youtubeError: "Reconnect YouTube", youtubeUploadedAt: null },
      connection: conn,
      gate: { ok: true },
    });
    expect(await getPostYoutube("p1")).toMatchObject({ error: null });
  });
  it("skips the preview when the video can't be uploaded", async () => {
    (loadUploadInputs as jest.Mock).mockResolvedValue({
      post: { id: "p1" },
      video: null,
      connection: null,
      gate: { ok: false, reason: "NO_VIDEO" },
    });
    expect(await getPostYoutube("p1")).toMatchObject({ preview: null, channelTitle: null });
  });
});
