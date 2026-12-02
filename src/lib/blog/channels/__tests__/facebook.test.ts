jest.mock("@/lib/meta/connection", () => ({
  getMetaConnection: jest.fn(),
  markMetaBroken: jest.fn(),
  decryptPageToken: jest.fn(() => "pt"),
}));

import { getMetaConnection, markMetaBroken } from "@/lib/meta/connection";
import { META_BROKEN } from "@/lib/meta/errors";
import { facebookConnector } from "@/lib/blog/channels/facebook";

const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;
const res = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const conn = { id: "m1", pageId: "p1", pageTokenEnc: "enc", igUserId: "ig1", lastError: null };
const body = (n: number) => new URLSearchParams(fetchMock.mock.calls[n][1].body as string);

beforeEach(() => {
  jest.clearAllMocks();
  process.env.PLATFORM_META_APP_ID = "1";
  process.env.PLATFORM_META_APP_SECRET = "sec";
  (getMetaConnection as jest.Mock).mockResolvedValue(conn);
});

test("posts a link post when the blog is live", async () => {
  fetchMock.mockResolvedValueOnce(res(200, { id: "p1_9" }));
  const out = await facebookConnector.publish({ clientAccountId: "c1", text: "Hi", link: "https://acme.com/p", imageUrl: "https://img" });
  expect(fetchMock.mock.calls[0][0]).toBe("https://graph.facebook.com/v24.0/p1/feed");
  expect(body(0).get("link")).toBe("https://acme.com/p");
  expect(body(0).get("message")).toBe("Hi");
  expect(out).toEqual({ externalId: "p1_9", url: "https://www.facebook.com/p1_9" });
});

test("posts a photo with the message when there's no link", async () => {
  fetchMock.mockResolvedValueOnce(res(200, { id: "photo1", post_id: "p1_10" }));
  const out = await facebookConnector.publish({ clientAccountId: "c1", text: "Hi", link: null, imageUrl: "https://img" });
  expect(fetchMock.mock.calls[0][0]).toBe("https://graph.facebook.com/v24.0/p1/photos");
  expect(body(0).get("url")).toBe("https://img");
  expect(body(0).get("message")).toBe("Hi");
  expect(out.externalId).toBe("p1_10");
});

test("posts text only with neither", async () => {
  fetchMock.mockResolvedValueOnce(res(200, { id: "p1_11" }));
  await facebookConnector.publish({ clientAccountId: "c1", text: "Hi", link: null, imageUrl: null });
  expect(fetchMock.mock.calls[0][0]).toBe("https://graph.facebook.com/v24.0/p1/feed");
  expect(body(0).get("link")).toBeNull();
});

test("190 marks the connection broken", async () => {
  fetchMock.mockResolvedValueOnce(res(400, { error: { code: 190, message: "expired" } }));
  await expect(facebookConnector.publish({ clientAccountId: "c1", text: "Hi", link: "https://acme.com/p" })).rejects.toThrow(META_BROKEN);
  expect(markMetaBroken).toHaveBeenCalledWith("m1");
});

test("isConnected is false with a pending page pick or a broken connection", async () => {
  expect(await facebookConnector.isConnected("c1")).toBe(true);
  (getMetaConnection as jest.Mock).mockResolvedValue({ ...conn, pageId: null, pageTokenEnc: null });
  expect(await facebookConnector.isConnected("c1")).toBe(false);
  (getMetaConnection as jest.Mock).mockResolvedValue({ ...conn, lastError: META_BROKEN });
  expect(await facebookConnector.isConnected("c1")).toBe(false);
});

test("no connection says where to connect", async () => {
  (getMetaConnection as jest.Mock).mockResolvedValue(null);
  await expect(facebookConnector.publish({ clientAccountId: "c1", text: "Hi", link: null })).rejects.toThrow(/Connect Facebook & Instagram/);
});
