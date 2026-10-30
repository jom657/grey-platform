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
}));
jest.mock("@/lib/youtube/oauth", () => ({ isYoutubeUploadConfigured: jest.fn(() => true) }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getConnection, deleteConnection } from "@/lib/youtube/connection";
import { disconnectYoutube, getYoutubeConnection } from "@/actions/blog-youtube";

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
  it("refuses members", async () => {
    (requireAdminOrManager as jest.Mock).mockResolvedValueOnce({ userId: "u2", role: "MEMBER" });
    expect(await disconnectYoutube("c1")).toMatchObject({ ok: false });
    expect(deleteConnection).not.toHaveBeenCalled();
  });
  it("deletes for managers", async () => {
    expect(await disconnectYoutube("c1")).toEqual({ ok: true });
    expect(deleteConnection).toHaveBeenCalledWith("c1");
  });
});
