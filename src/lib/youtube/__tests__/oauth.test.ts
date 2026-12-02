import {
  buildAuthUrl,
  exchangeCode,
  getAccessToken,
  isYoutubeUploadConfigured,
  signState,
  verifyState,
  YoutubeAuthError,
} from "@/lib/youtube/oauth";
import { encryptKey } from "@/lib/agents/security/crypto";

const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;
const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

beforeEach(() => {
  fetchMock.mockReset();
  process.env.AUTH_SECRET = "test-secret";
  process.env.AGENT_ENCRYPTION_KEY = "a".repeat(64);
  process.env.PLATFORM_YOUTUBE_CLIENT_ID = "cid";
  process.env.PLATFORM_YOUTUBE_CLIENT_SECRET = "csecret";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.com";
});

describe("state", () => {
  it("round-trips a state", () => {
    expect(verifyState(signState({ clientAccountId: "c1", userId: "u1" }, 1000), 2000)).toEqual({ clientAccountId: "c1", userId: "u1" });
  });
  it("rejects an expired state", () => {
    expect(verifyState(signState({ clientAccountId: "c1", userId: "u1" }, 1000), 1000 + 10 * 60 * 1000 + 1)).toBeNull();
  });
  it("rejects a tampered state or garbage", () => {
    const s = signState({ clientAccountId: "c1", userId: "u1" }, 1000);
    const [payload, sig] = s.split(".");
    const forged = Buffer.from(Buffer.from(payload, "base64url").toString().replace('"c1"', '"c2"')).toString("base64url");
    expect(verifyState(`${forged}.${sig}`, 2000)).toBeNull();
    expect(verifyState("garbage", 2000)).toBeNull();
    expect(verifyState("", 2000)).toBeNull();
  });
});

describe("config + auth url", () => {
  it("is configured only with both env vars", () => {
    expect(isYoutubeUploadConfigured()).toBe(true);
    delete process.env.PLATFORM_YOUTUBE_CLIENT_SECRET;
    expect(isYoutubeUploadConfigured()).toBe(false);
  });
  it("builds the auth url", () => {
    const u = new URL(buildAuthUrl("st"));
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("scope")).toBe(
      "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly"
    );
    expect(u.searchParams.get("redirect_uri")).toBe("https://app.example.com/api/integrations/youtube/oauth/callback");
    expect(u.searchParams.get("state")).toBe("st");
    expect(u.searchParams.get("client_id")).toBe("cid");
  });
});

describe("tokens", () => {
  it("exchangeCode returns the tokens", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { refresh_token: "r", access_token: "a", expires_in: 3600 }));
    await expect(exchangeCode("code")).resolves.toEqual({ refreshToken: "r", accessToken: "a", expiresIn: 3600 });
  });
  it("exchangeCode throws when no refresh token comes back", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { access_token: "a", expires_in: 3600 }));
    await expect(exchangeCode("code")).rejects.toBeInstanceOf(YoutubeAuthError);
  });
  it("getAccessToken caches until near expiry", async () => {
    fetchMock.mockResolvedValue(json(200, { access_token: "tok", expires_in: 3600 }));
    const enc = encryptKey("refresh");
    await expect(getAccessToken("conn-cache", enc)).resolves.toBe("tok");
    await expect(getAccessToken("conn-cache", enc)).resolves.toBe("tok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("getAccessToken maps invalid_grant", async () => {
    fetchMock.mockResolvedValueOnce(json(400, { error: "invalid_grant" }));
    await expect(getAccessToken("conn-bad", encryptKey("refresh"))).rejects.toMatchObject({ code: "INVALID_GRANT" });
  });
});
