import { isGbpConfigured, getGbpAccessToken } from "@/lib/gbp/oauth";

const OLD = process.env;
beforeEach(() => {
  jest.resetAllMocks();
  process.env = {
    ...OLD,
    GOOGLE_GBP_CLIENT_ID: "id",
    GOOGLE_GBP_CLIENT_SECRET: "sec",
    GOOGLE_GBP_REFRESH_TOKEN: "ref",
  };
  (globalThis as { gbpToken?: unknown }).gbpToken = undefined;
  global.fetch = jest.fn();
});
afterAll(() => {
  process.env = OLD;
});

it("isGbpConfigured true only with all three env vars", () => {
  expect(isGbpConfigured()).toBe(true);
  delete process.env.GOOGLE_GBP_REFRESH_TOKEN;
  expect(isGbpConfigured()).toBe(false);
});

it("mints an access token from the refresh token", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({
    ok: true,
    json: async () => ({ access_token: "AT", expires_in: 3600 }),
  });
  const t = await getGbpAccessToken();
  expect(t).toBe("AT");
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe("https://oauth2.googleapis.com/token");
  expect(init.method).toBe("POST");
});

it("throws GbpOauthError on refresh failure", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 400, text: async () => "bad" });
  await expect(getGbpAccessToken()).rejects.toThrow(/OAuth refresh failed/);
});
