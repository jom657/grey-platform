import { facebookReelPublished, publishFacebookReel } from "@/lib/meta/reels";

const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;
const res = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.PLATFORM_META_APP_SECRET = "sec";
  delete process.env.META_GRAPH_VERSION;
});

const input = { pageId: "p1", pageToken: "pt", videoUrl: "https://app.test/m/tok", description: "Three reasons" };

test("start → rupload with file_url → finish", async () => {
  fetchMock
    .mockResolvedValueOnce(res(200, { video_id: "vid1", upload_url: "https://rupload.facebook.com/video-upload/v24.0/vid1" }))
    .mockResolvedValueOnce(res(200, { success: true }))
    .mockResolvedValueOnce(res(200, { success: true }));
  await expect(publishFacebookReel(input)).resolves.toEqual({ videoId: "vid1", url: "https://www.facebook.com/reel/vid1" });

  const [startUrl, startInit] = fetchMock.mock.calls[0];
  expect(startUrl).toBe("https://graph.facebook.com/v24.0/p1/video_reels");
  expect(new URLSearchParams(startInit.body).get("upload_phase")).toBe("start");

  const [upUrl, upInit] = fetchMock.mock.calls[1];
  expect(upUrl).toBe("https://rupload.facebook.com/video-upload/v24.0/vid1");
  expect(upInit.headers).toMatchObject({ file_url: "https://app.test/m/tok", Authorization: "OAuth pt" });

  const finish = new URLSearchParams(fetchMock.mock.calls[2][1].body);
  expect(finish.get("upload_phase")).toBe("finish");
  expect(finish.get("video_id")).toBe("vid1");
  expect(finish.get("video_state")).toBe("PUBLISHED");
  expect(finish.get("description")).toBe("Three reasons");
});

test("hands the video id to onStarted before uploading", async () => {
  const seen: string[] = [];
  fetchMock
    .mockResolvedValueOnce(res(200, { video_id: "vid1" }))
    .mockImplementationOnce(async () => {
      seen.push("rupload");
      return res(200, { success: true });
    })
    .mockResolvedValueOnce(res(200, { success: true }));
  await publishFacebookReel({ ...input, onStarted: async (id) => void seen.push(`started:${id}`) });
  expect(seen).toEqual(["started:vid1", "rupload"]);
});

test("facebookReelPublished is true only when publishing completed", async () => {
  fetchMock.mockResolvedValueOnce(res(200, { status: { video_status: "ready", publishing_phase: { status: "complete" } } }));
  await expect(facebookReelPublished("vid1", "pt")).resolves.toBe(true);
  expect(fetchMock.mock.calls[0][0]).toContain("/vid1?");
  fetchMock.mockResolvedValueOnce(res(200, { status: { video_status: "upload_complete", publishing_phase: { status: "not_started" } } }));
  await expect(facebookReelPublished("vid1", "pt")).resolves.toBe(false);
  fetchMock.mockResolvedValueOnce(res(400, { error: { code: 100, message: "Unsupported get request" } }));
  await expect(facebookReelPublished("vid1", "pt")).resolves.toBe(false);
});

test("a rupload failure throws MetaError", async () => {
  fetchMock
    .mockResolvedValueOnce(res(200, { video_id: "vid1" }))
    .mockResolvedValueOnce(res(400, { debug_info: { message: "bad file" } }));
  await expect(publishFacebookReel(input)).rejects.toMatchObject({ name: "MetaError" });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
