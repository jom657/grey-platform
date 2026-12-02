jest.mock("@/lib/meta/connection", () => ({
  getMetaConnection: jest.fn(),
  markMetaBroken: jest.fn(),
  decryptPageToken: jest.fn(() => "pt"),
}));
jest.mock("@/lib/meta/instagram", () => ({
  createIgContainer: jest.fn(),
  waitForIgContainer: jest.fn(),
  publishIgContainer: jest.fn(),
}));

import { getMetaConnection } from "@/lib/meta/connection";
import { createIgContainer, publishIgContainer, waitForIgContainer } from "@/lib/meta/instagram";
import { SHARE_GATE_MESSAGE } from "@/lib/meta/share-messages";
import { instagramConnector } from "@/lib/blog/channels/instagram";

const conn = { id: "m1", pageId: "p1", pageTokenEnc: "enc", igUserId: "ig1", lastError: null };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.PLATFORM_META_APP_ID = "1";
  process.env.PLATFORM_META_APP_SECRET = "sec";
  (getMetaConnection as jest.Mock).mockResolvedValue(conn);
});

test("refuses without an image", async () => {
  await expect(instagramConnector.publish({ clientAccountId: "c1", text: "Hi", link: null, imageUrl: null })).rejects.toThrow(
    "Instagram needs a featured image"
  );
  expect(createIgContainer).not.toHaveBeenCalled();
});

test("container → finished → publish", async () => {
  (createIgContainer as jest.Mock).mockResolvedValue("c1");
  (waitForIgContainer as jest.Mock).mockResolvedValue("FINISHED");
  (publishIgContainer as jest.Mock).mockResolvedValue({ mediaId: "m9", url: "https://instagram.com/p/x" });
  const out = await instagramConnector.publish({ clientAccountId: "c1", text: "Hi #a #b #c", link: "https://acme.com/p", imageUrl: "https://img" });
  expect(createIgContainer).toHaveBeenCalledWith({ igUserId: "ig1", pageToken: "pt", params: { image_url: "https://img", caption: "Hi #a #b #c" } });
  expect(out).toEqual({ externalId: "m9", url: "https://instagram.com/p/x" });
});

test("still processing after the wait asks to try again", async () => {
  (createIgContainer as jest.Mock).mockResolvedValue("c1");
  (waitForIgContainer as jest.Mock).mockResolvedValue("IN_PROGRESS");
  await expect(instagramConnector.publish({ clientAccountId: "c1", text: "Hi", link: null, imageUrl: "https://img" })).rejects.toThrow(
    /still processing the image/
  );
  expect(publishIgContainer).not.toHaveBeenCalled();
});

test("no Instagram account throws the NO_INSTAGRAM text and isn't connected", async () => {
  (getMetaConnection as jest.Mock).mockResolvedValue({ ...conn, igUserId: null });
  await expect(instagramConnector.publish({ clientAccountId: "c1", text: "Hi", link: null, imageUrl: "https://img" })).rejects.toThrow(
    SHARE_GATE_MESSAGE.NO_INSTAGRAM
  );
  expect(await instagramConnector.isConnected("c1")).toBe(false);
});
