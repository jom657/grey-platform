jest.mock("@/lib/video-editor/run", () => ({ runForToken: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { videoProject: { findUnique: jest.fn() } } }));
jest.mock("@/lib/app-url", () => ({ publicAppUrl: () => "https://app.example" }));
jest.mock("@/lib/google-drive", () => ({ getDriveAccessToken: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({ fetchPreview: jest.fn() }));
jest.mock("@/lib/platform/client-drive", () => ({
  ...jest.requireActual("@/lib/platform/client-drive"),
  getClientDrive: jest.fn(),
}));
jest.mock("@/lib/video-editor/client-drive", () => ({
  ...jest.requireActual("@/lib/video-editor/client-drive"),
  countDriveCall: jest.fn(),
  driveApi: jest.fn(() => ({})),
  listClientFolder: jest.fn(async () => ({ folder: { id: "media", name: "Media" }, folders: [], files: [] })),
  searchClientDrive: jest.fn(async () => []),
  pickClientFile: jest.fn(async () => ({ driveFileId: "file_1234567890", name: "roof.jpg", kind: "IMAGE", folder: "Job" })),
}));

import prisma from "@/lib/prisma";
import { runForToken } from "@/lib/video-editor/run";
import { countDriveCall, ClientDriveError, listClientFolder, pickClientFile } from "@/lib/video-editor/client-drive";
import { DriveAccountError, getClientDrive } from "@/lib/platform/client-drive";
import { GET as list } from "../[runId]/drive/list/route";
import { GET as search } from "../[runId]/drive/search/route";
import { POST as pick } from "../[runId]/drive/pick/route";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const p = <T extends object>(o: T) => ({ params: Promise.resolve(o) });
const post = (body: object) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  jest.clearAllMocks();
  (runForToken as jest.Mock).mockResolvedValue({ id: "r1", projectId: "p1", status: "RUNNING" });
  db.videoProject.findUnique.mockResolvedValue({ clientDriveFolderId: "root" });
  (countDriveCall as jest.Mock).mockResolvedValue(true);
  (getClientDrive as jest.Mock).mockResolvedValue({ account: "house", drive: {}, accessToken: async () => "t" });
});

it("browses an agency client's Drive with its own account, and refuses with none (no env Drive)", async () => {
  db.videoProject.findUnique.mockResolvedValue({ clientDriveFolderId: "root", clientAccountId: "agency-client" });
  await list(new Request("https://x/l?t=good"), p({ runId: "r1" }));
  expect(getClientDrive).toHaveBeenCalledWith({ clientAccountId: "agency-client" }, "root");
  (getClientDrive as jest.Mock).mockRejectedValueOnce(new DriveAccountError("The platform Google account isn't connected", "platform"));
  const r = await list(new Request("https://x/l?t=good"), p({ runId: "r1" }));
  expect(r.status).toBe(503);
  expect(listClientFolder).toHaveBeenCalledTimes(1);
});

it("refuses an invalid run link", async () => {
  (runForToken as jest.Mock).mockResolvedValue(null);
  const r = await list(new Request("https://x/l?t=bad"), p({ runId: "r1" }));
  expect(r.status).toBe(403);
});

it("404s when the project has no client Drive", async () => {
  db.videoProject.findUnique.mockResolvedValue({ clientDriveFolderId: null });
  const r = await search(new Request("https://x/s?t=good&q=roof"), p({ runId: "r1" }));
  expect(r.status).toBe(404);
});

it("stops browsing at the per-run call cap", async () => {
  (countDriveCall as jest.Mock).mockResolvedValue(false);
  const r = await list(new Request("https://x/l?t=good"), p({ runId: "r1" }));
  expect(r.status).toBe(429);
  expect(listClientFolder).not.toHaveBeenCalled();
});

it("lists a folder scoped to the client's root", async () => {
  const r = await list(new Request("https://x/l?t=good&folder=job"), p({ runId: "r1" }));
  expect(r.status).toBe(200);
  expect(listClientFolder).toHaveBeenCalledWith({}, "root", "job");
});

it("maps scope errors to their status", async () => {
  (listClientFolder as jest.Mock).mockRejectedValueOnce(new ClientDriveError("That folder is outside the client's Drive", 403));
  const r = await list(new Request("https://x/l?t=good&folder=other"), p({ runId: "r1" }));
  expect(r.status).toBe(403);
  expect(await r.json()).toEqual({ error: "That folder is outside the client's Drive" });
});

it("picks a file and answers its download URL on the public app URL", async () => {
  const bad = await pick(new Request("https://x/p?t=good", post({ fileId: "../x" })), p({ runId: "r1" }));
  expect(bad.status).toBe(400);
  const r = await pick(new Request("https://internal:8080/p?t=good", post({ fileId: "file_1234567890" })), p({ runId: "r1" }));
  expect(r.status).toBe(200);
  expect(pickClientFile).toHaveBeenCalledWith({}, { projectId: "p1", rootId: "root", fileId: "file_1234567890" });
  expect((await r.json()).url).toBe("https://app.example/api/video/runs/r1/sources/file_1234567890?t=good");
});
