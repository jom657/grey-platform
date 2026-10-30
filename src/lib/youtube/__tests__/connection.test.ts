jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    youtubeConnection: { upsert: jest.fn(), findUnique: jest.fn(), update: jest.fn(), delete: jest.fn() },
  },
}));

jest.mock("@/lib/youtube/oauth", () => ({
  ...jest.requireActual("@/lib/youtube/oauth"),
  forgetAccessToken: jest.fn(),
}));

import prisma from "@/lib/prisma";
import { forgetAccessToken } from "@/lib/youtube/oauth";
import { channelMatchesSetting, fetchMyChannel, saveConnection } from "@/lib/youtube/connection";
import { decryptKey } from "@/lib/agents/security/crypto";

const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;
const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const upsert = prisma.youtubeConnection.upsert as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.AGENT_ENCRYPTION_KEY = "b".repeat(64);
});

describe("fetchMyChannel", () => {
  it("maps the channel", async () => {
    fetchMock.mockResolvedValueOnce(
      json(200, {
        items: [{ id: "UC1", snippet: { title: "Acme", customUrl: "@acme", thumbnails: { default: { url: "https://t/1.jpg" } } } }],
      })
    );
    await expect(fetchMyChannel("tok")).resolves.toEqual({
      channelId: "UC1",
      channelTitle: "Acme",
      channelThumb: "https://t/1.jpg",
      channelHandle: "@acme",
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain("channels?part=snippet&mine=true");
  });
  it("throws when the account has no channel", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { items: [] }));
    await expect(fetchMyChannel("tok")).rejects.toThrow(/no YouTube channel/);
  });
});

describe("saveConnection", () => {
  it("upserts an encrypted token and clears lastError", async () => {
    await saveConnection("c1", "u1", "plain-refresh", { channelId: "UC1", channelTitle: "Acme", channelThumb: null, channelHandle: null });
    const arg = upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ clientAccountId: "c1" });
    expect(arg.create.refreshTokenEnc).not.toBe("plain-refresh");
    expect(decryptKey(arg.create.refreshTokenEnc)).toBe("plain-refresh");
    expect(arg.update.lastError).toBeNull();
    expect(decryptKey(arg.update.refreshTokenEnc)).toBe("plain-refresh");
  });
  it("drops the old account's cached access token on reconnect", async () => {
    upsert.mockResolvedValueOnce({ id: "yc9" });
    await saveConnection("c1", "u1", "r", { channelId: "UC1", channelTitle: "New", channelThumb: null, channelHandle: null });
    expect(forgetAccessToken).toHaveBeenCalledWith("yc9");
  });
});

describe("channelMatchesSetting", () => {
  const id = `UC${"a".repeat(22)}`;
  const ch = { channelId: id, channelHandle: "@Acme" };
  it("compares ids and handles", () => {
    expect(channelMatchesSetting(ch, id)).toBe(true);
    expect(channelMatchesSetting(ch, `UC${"b".repeat(22)}`)).toBe(false);
    expect(channelMatchesSetting(ch, "https://youtube.com/@acme")).toBe(true);
    expect(channelMatchesSetting(ch, "@other")).toBe(false);
  });
  it("is unknown without a setting", () => {
    expect(channelMatchesSetting(ch, null)).toBeNull();
  });
});
