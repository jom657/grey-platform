jest.mock("@/lib/platform/client-drive", () => ({
  ...jest.requireActual("@/lib/platform/client-drive"),
  getClientDrive: jest.fn(async () => ({ account: "agency", drive: {}, accountEmail: null, accessToken: async () => "t" })),
}));

import { streamDriveFile } from "@/lib/video-editor/drive-stream";

it("sends non-ASCII download names safely", async () => {
  const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(new Response("x", { status: 200, headers: { "Content-Type": "video/mp4" } }));
  const r = await streamDriveFile("f", new Request("https://x"), null, { download: "Roof — “promo” 🎬 v1.mp4" });
  expect(r.status).toBe(200);
  const cd = r.headers.get("content-disposition")!;
  expect(cd).toContain(`filename*=UTF-8''${encodeURIComponent("Roof — “promo” 🎬 v1.mp4")}`);
  expect(cd).toMatch(/^attachment; filename="[\x20-\x7e]+"/);
  fetchMock.mockRestore();
});
