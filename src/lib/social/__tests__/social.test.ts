jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { socialConnection: { findUnique: jest.fn(), update: jest.fn() } },
}));
jest.mock("@/lib/agents/security/crypto", () => ({ decryptKey: (s: string) => s.replace(/^enc:/, ""), encryptKey: (s: string) => `enc:${s}` }));
jest.mock("@/lib/agencies/agency", () => ({ getAgencyForClient: jest.fn() }));

import prisma from "@/lib/prisma";
import { getAgencyForClient } from "@/lib/agencies/agency";
import { escapeLittleText } from "@/lib/social/providers/linkedin";
import { composeXText } from "@/lib/social/providers/x";
import { socialErrorFrom, syndicationHtml } from "@/lib/social/http";
import { getSocialProvider, providerForChannel, socialRedirectUri } from "@/lib/social/providers";
import { socialOAuthConnector } from "@/lib/blog/channels/social-oauth";

const findUnique = prisma.socialConnection.findUnique as jest.Mock;
const agency = getAgencyForClient as jest.Mock;
const fetchMock = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.LINKEDIN_CLIENT_ID = "id";
  process.env.LINKEDIN_CLIENT_SECRET = "secret";
  process.env.NEXT_PUBLIC_APP_URL = "https://magnetos.io/";
});

const row = { id: "sc1", provider: "linkedin", accountId: "urn:li:person:1", targetId: "urn:li:organization:7", targetUrl: null, accessTokenEnc: "enc:tok", refreshTokenEnc: null, expiresAt: null, lastError: null };

it("redirect URL is the same pattern for every provider", () => {
  expect(socialRedirectUri(getSocialProvider("linkedin")!)).toBe("https://magnetos.io/api/integrations/linkedin/oauth/callback");
  expect(socialRedirectUri(getSocialProvider("x")!)).toBe("https://magnetos.io/api/integrations/x/oauth/callback");
  expect(getSocialProvider("meta")).toBeNull();
  expect(providerForChannel("TUMBLR")?.id).toBe("tumblr");
});

it("LinkedIn little text escapes markup characters", () => {
  expect(escapeLittleText("Fix (fast) #plumbing @home")).toBe("Fix \\(fast\\) \\#plumbing \\@home");
});

it("X text keeps the link and fits 280 characters", () => {
  expect(composeXText("Short tip", "https://acme.com/a")).toBe("Short tip\nhttps://acme.com/a");
  const long = composeXText("a".repeat(300), "https://acme.com/a");
  const [body] = long.split("\n");
  expect(body.length + 1 + 23).toBeLessThanOrEqual(280);
  expect(composeXText("b".repeat(300), null).length).toBe(280);
});

it("syndication body escapes text and links back to the full post", () => {
  expect(syndicationHtml("One <b>\n\nTwo", "https://acme.com/a?x=1&y=2", "Title")).toBe(
    '<p>One &lt;b&gt;</p>\n<p>Two</p>\n<p>Read the full article: <a href="https://acme.com/a?x=1&amp;y=2">Title</a></p>'
  );
});

it("a 401 or invalid_grant means reconnect", () => {
  expect(socialErrorFrom("LinkedIn", 401, {}).kind).toBe("AUTH");
  expect(socialErrorFrom("Pinterest", 400, { error: "invalid_grant" }).kind).toBe("AUTH");
  expect(socialErrorFrom("X", 429, {}).kind).toBe("LIMIT");
});

it("house client: LinkedIn posts to the picked company page with a link card", async () => {
  agency.mockResolvedValue({ kind: "HOUSE" });
  findUnique.mockResolvedValue(row);
  fetchMock.mockResolvedValue(new Response("", { status: 201, headers: { "x-restli-id": "urn:li:share:99" } }));
  const c = socialOAuthConnector("LINKEDIN");
  expect(await c.isConnected("cla")).toBe(true);
  const out = await c.publish({ clientAccountId: "cla", text: "New post", link: "https://acme.com/a", title: "A title" });
  expect(out).toEqual({ externalId: "urn:li:share:99", url: "https://www.linkedin.com/feed/update/urn:li:share:99/" });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("https://api.linkedin.com/rest/posts");
  expect(init.headers.Authorization).toBe("Bearer tok");
  const body = JSON.parse(init.body);
  expect(body.author).toBe("urn:li:organization:7");
  expect(body.content).toEqual({ article: { source: "https://acme.com/a", title: "A title" } });
});

it("white-label client: not connected, publish refused, nothing sent", async () => {
  agency.mockResolvedValue({ kind: "WHITE_LABEL" });
  findUnique.mockResolvedValue(row);
  const c = socialOAuthConnector("LINKEDIN");
  expect(await c.isConnected("cla")).toBe(false);
  await expect(c.publish({ clientAccountId: "cla", text: "x", link: null })).rejects.toThrow(/white-label/);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("a rejected token marks the connection Reconnect", async () => {
  agency.mockResolvedValue({ kind: "HOUSE" });
  findUnique.mockResolvedValue(row);
  fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
  await expect(socialOAuthConnector("LINKEDIN").publish({ clientAccountId: "cla", text: "x", link: null })).rejects.toThrow(/Reconnect LinkedIn/);
  expect(prisma.socialConnection.update).toHaveBeenCalledWith({ where: { id: "sc1" }, data: { lastError: "Reconnect LinkedIn" } });
});

it("an expiring token is refreshed and saved before posting", async () => {
  agency.mockResolvedValue({ kind: "HOUSE" });
  findUnique.mockResolvedValue({ ...row, refreshTokenEnc: "enc:ref", expiresAt: new Date(Date.now() + 60_000) });
  fetchMock
    .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "new", expires_in: 3600 }), { status: 200 }))
    .mockResolvedValueOnce(new Response("", { status: 201, headers: { "x-restli-id": "urn:li:share:1" } }));
  await socialOAuthConnector("LINKEDIN").publish({ clientAccountId: "cla", text: "x", link: null });
  expect(prisma.socialConnection.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ accessTokenEnc: "enc:new" }) }));
  expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer new");
});
