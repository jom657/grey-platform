import { createIgContainer, publishIgContainer, waitForIgContainer } from "@/lib/meta/instagram";

const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;
const res = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.PLATFORM_META_APP_SECRET = "sec";
});

test("creates a container with the given params", async () => {
  fetchMock.mockResolvedValueOnce(res(200, { id: "c1" }));
  await expect(createIgContainer({ igUserId: "ig1", pageToken: "pt", params: { media_type: "REELS", video_url: "u" } })).resolves.toBe("c1");
  expect(fetchMock.mock.calls[0][0]).toBe("https://graph.facebook.com/v24.0/ig1/media");
  expect(new URLSearchParams(fetchMock.mock.calls[0][1].body).get("media_type")).toBe("REELS");
});

test("waits until FINISHED", async () => {
  fetchMock.mockResolvedValueOnce(res(200, { status_code: "IN_PROGRESS" })).mockResolvedValueOnce(res(200, { status_code: "FINISHED" }));
  await expect(waitForIgContainer("c1", "pt", { intervalMs: 0 })).resolves.toBe("FINISHED");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("returns IN_PROGRESS when time runs out, after one check", async () => {
  fetchMock.mockResolvedValue(res(200, { status_code: "IN_PROGRESS" }));
  await expect(waitForIgContainer("c1", "pt", { timeoutMs: 0 })).resolves.toBe("IN_PROGRESS");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("an already published container says PUBLISHED, not FINISHED", async () => {
  fetchMock.mockResolvedValueOnce(res(200, { status_code: "PUBLISHED" }));
  await expect(waitForIgContainer("c1", "pt", { timeoutMs: 0 })).resolves.toBe("PUBLISHED");
});

test("ERROR throws", async () => {
  fetchMock.mockResolvedValueOnce(res(200, { status_code: "ERROR" }));
  await expect(waitForIgContainer("c1", "pt", { intervalMs: 0 })).rejects.toThrow(/couldn't process/);
});

test("publish returns the permalink", async () => {
  fetchMock.mockResolvedValueOnce(res(200, { id: "m1" })).mockResolvedValueOnce(res(200, { permalink: "https://instagram.com/reel/x" }));
  await expect(publishIgContainer("ig1", "pt", "c1")).resolves.toEqual({ mediaId: "m1", url: "https://instagram.com/reel/x" });
  expect(new URLSearchParams(fetchMock.mock.calls[0][1].body).get("creation_id")).toBe("c1");
});
