jest.mock("@/lib/video-editor/run", () => ({ runForToken: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    videoSource: { findFirst: jest.fn() },
    videoProject: { findUnique: jest.fn() },
    videoVersion: { findFirst: jest.fn() },
  },
}));
jest.mock("@/lib/platform/client-drive", () => ({
  ...jest.requireActual("@/lib/platform/client-drive"),
  getClientDrive: jest.fn(async () => ({ account: "agency", drive: {}, accountEmail: null, accessToken: async () => "drive-token" })),
}));
jest.mock("@/lib/photos/drive", () => ({ fetchFullImage: jest.fn() }));
jest.mock("@/lib/video-editor/drive-upload", () => ({
  createResumableUpload: jest.fn(async () => "https://upload.example/session"),
}));
jest.mock("@/lib/video-editor/versions", () => ({
  ...jest.requireActual("@/lib/video-editor/versions"),
  registerVersion: jest.fn(async () => ({ ok: true, versionId: "v1" })),
}));
jest.mock("@/lib/blog/qa-video", () => ({ adoptIfPending: jest.fn(async () => undefined) }));

import prisma from "@/lib/prisma";
import { runForToken } from "@/lib/video-editor/run";
import { registerVersion } from "@/lib/video-editor/versions";
import { adoptIfPending } from "@/lib/blog/qa-video";
import { GET as getSource } from "../[runId]/sources/[fileId]/route";
import { POST as postUploadUrl } from "../[runId]/upload-url/route";
import { POST as postVersion } from "../[runId]/version/route";
import { GET as getBackup } from "../[runId]/backup/route";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const token = runForToken as jest.Mock;
const RUN = { id: "r1", projectId: "p1", kind: "EDIT", status: "RUNNING" };
const p = <T extends object>(o: T) => ({ params: Promise.resolve(o) });
const json = (body: object) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  jest.clearAllMocks();
  token.mockResolvedValue(RUN);
});

it("refuses every route once the run's token is no longer valid", async () => {
  token.mockResolvedValue(null);
  const responses = await Promise.all([
    getSource(new Request("https://x/s?t=old"), p({ runId: "r1", fileId: "f1" })),
    postUploadUrl(new Request("https://x/u?t=old", json({ kind: "draft", mimeType: "video/mp4", size: 100 })), p({ runId: "r1" })),
    postVersion(new Request("https://x/v?t=old", json({})), p({ runId: "r1" })),
    getBackup(new Request("https://x/b?t=old"), p({ runId: "r1" })),
  ]);
  for (const r of responses) {
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ error: "Invalid or expired run link" });
  }
});

it("only serves the project's included sources", async () => {
  db.videoSource.findFirst.mockResolvedValue(null);
  const r = await getSource(new Request("https://x/s?t=good"), p({ runId: "r1", fileId: "nope" }));
  expect(r.status).toBe(404);
  expect(db.videoSource.findFirst).toHaveBeenCalledWith({ where: { projectId: "p1", driveFileId: "nope", included: true } });
});

it("streams videos with Range passed through", async () => {
  db.videoSource.findFirst.mockResolvedValue({ driveFileId: "f2", kind: "VIDEO", mimeType: "video/mp4", name: "b.mp4" });
  const upstream = new Response("0123456789", {
    status: 206,
    headers: { "Content-Range": "bytes 0-9/1000", "Content-Length": "10", "Content-Type": "video/mp4" },
  });
  const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(upstream);
  const r = await getSource(new Request("https://x/s?t=good", { headers: { Range: "bytes=0-9" } }), p({ runId: "r1", fileId: "f2" }));
  expect(r.status).toBe(206);
  expect(r.headers.get("content-range")).toBe("bytes 0-9/1000");
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://www.googleapis.com/drive/v3/files/f2?alt=media&supportsAllDrives=true");
  expect((init.headers as Record<string, string>).Range).toBe("bytes=0-9");
  expect((init.headers as Record<string, string>).Authorization).toBe("Bearer drive-token");
  fetchMock.mockRestore();
});

it("issues resumable upload URLs within the size limits", async () => {
  db.videoProject.findUnique.mockResolvedValue({ title: "Roof promo", outputDriveFolderId: "out" });
  db.videoVersion.findFirst.mockResolvedValue({ number: 2 });
  const tooBig = await postUploadUrl(new Request("https://x/u?t=good", json({ kind: "draft", mimeType: "video/mp4", size: 3e9 })), p({ runId: "r1" }));
  expect(tooBig.status).toBe(400);
  const badKind = await postUploadUrl(new Request("https://x/u?t=good", json({ kind: "exe", mimeType: "x", size: 1 })), p({ runId: "r1" }));
  expect(badKind.status).toBe(400);
  const ok = await postUploadUrl(new Request("https://x/u?t=good", json({ kind: "draft", mimeType: "video/mp4", size: 5e6 })), p({ runId: "r1" }));
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ uploadUrl: "https://upload.example/session", name: "Roof promo v3 (draft).mp4" });
});

it("registers a version", async () => {
  const r = await postVersion(new Request("https://x/v?t=good", json({ driveFileId: "vid" })), p({ runId: "r1" }));
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true, versionId: "v1" });
  expect(adoptIfPending).toHaveBeenCalledWith("r1", "v1");
});

it("doesn't offer a rejected version to a waiting blog post", async () => {
  (registerVersion as jest.Mock).mockResolvedValueOnce({ ok: false, problems: ["Missing thumbnail"] });
  const r = await postVersion(new Request("https://x/v?t=good", json({ driveFileId: "vid" })), p({ runId: "r1" }));
  expect(r.status).toBe(400);
  expect(adoptIfPending).not.toHaveBeenCalled();
});

it("404s the backup when there is none", async () => {
  db.videoVersion.findFirst.mockResolvedValue(null);
  const r = await getBackup(new Request("https://x/b?t=good"), p({ runId: "r1" }));
  expect(r.status).toBe(404);
});
