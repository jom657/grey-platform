import { buildMetaAuthUrl, exchangeCodeForUserToken, listPages } from "@/lib/meta/oauth";

const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;
const res = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.PLATFORM_META_APP_ID = "app1";
  process.env.PLATFORM_META_APP_SECRET = "sec";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test";
  delete process.env.META_GRAPH_VERSION;
});

test("auth URL carries scopes, state and redirect", () => {
  const url = buildMetaAuthUrl("st8");
  expect(url.startsWith("https://www.facebook.com/v24.0/dialog/oauth?")).toBe(true);
  expect(url).toContain("client_id=app1");
  expect(url).toContain("state=st8");
  expect(url).toContain("response_type=code");
  expect(url).toContain(
    "scope=pages_show_list%2Cpages_read_engagement%2Cpages_manage_posts%2Cbusiness_management%2Cinstagram_basic%2Cinstagram_content_publish"
  );
  expect(url).toContain("redirect_uri=https%3A%2F%2Fapp.test%2Fapi%2Fintegrations%2Fmeta%2Foauth%2Fcallback");
});

test("exchange makes the token long-lived", async () => {
  fetchMock.mockResolvedValueOnce(res(200, { access_token: "short" })).mockResolvedValueOnce(res(200, { access_token: "long" }));
  await expect(exchangeCodeForUserToken("code1")).resolves.toBe("long");
  expect(fetchMock.mock.calls[0][0]).toContain("code=code1");
  const second = fetchMock.mock.calls[1][0] as string;
  expect(second).toContain("grant_type=fb_exchange_token&");
  expect(second).toContain("fb_exchange_token=short");
});

test("exchange failure throws a MetaError", async () => {
  fetchMock.mockResolvedValueOnce(res(400, { error: { code: 100, message: "bad code" } }));
  await expect(exchangeCodeForUserToken("x")).rejects.toMatchObject({ name: "MetaError", message: "Facebook said: bad code" });
});

test("listPages maps instagram_business_account and picture", async () => {
  fetchMock.mockResolvedValueOnce(
    res(200, {
      data: [
        {
          id: "p1",
          name: "Acme",
          access_token: "pt",
          picture: { data: { url: "u" } },
          instagram_business_account: { id: "ig1", username: "acme" },
        },
        { id: "p2", name: "B", access_token: "pt2" },
      ],
    })
  );
  await expect(listPages("ut")).resolves.toEqual([
    { id: "p1", name: "Acme", picture: "u", accessToken: "pt", igUserId: "ig1", igUsername: "acme" },
    { id: "p2", name: "B", picture: null, accessToken: "pt2", igUserId: null, igUsername: null },
  ]);
  expect(fetchMock.mock.calls[0][0]).toContain("/me/accounts?");
});
