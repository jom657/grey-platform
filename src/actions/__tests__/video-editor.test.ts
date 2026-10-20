jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/role-guards", () => ({ rejectIfClient: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    videoProject: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn() },
    videoPreset: { findUnique: jest.fn() },
    videoVersion: { count: jest.fn() },
    clientAccount: { findMany: jest.fn() },
    $transaction: jest.fn(),
  },
}));
jest.mock("@/lib/video-editor/sources", () => ({ resolveDriveLinks: jest.fn(), ensureOutputFolder: jest.fn(async () => "out") }));
jest.mock("@/lib/video-editor/run", () => ({
  submitTurn: jest.fn(async () => ({ started: true, runId: "r1" })),
  sweepStaleRuns: jest.fn(),
  VideoEditorError: class VideoEditorError extends Error {},
}));
jest.mock("@/lib/video-editor/limits", () => ({ getUsageToday: jest.fn(async () => ({ used: 0, cap: 20, enabled: true })) }));
jest.mock("@/lib/blog/video/drive", () => ({ clientDriveRoot: jest.fn(async () => null) }));
jest.mock("@/lib/google-drive", () => ({ extractFolderIdFromUrl: (u: string) => u.match(/folders\/([\w-]+)/)?.[1] ?? null }));
jest.mock("@/actions/blog", () => ({ listBlogClients: jest.fn(async () => []) }));

import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { resolveDriveLinks } from "@/lib/video-editor/sources";
import { submitTurn } from "@/lib/video-editor/run";
import { clientDriveRoot } from "@/lib/blog/video/drive";
import { listBlogClients } from "@/actions/blog";
import * as actions from "@/actions/video-editor";

const guard = rejectIfClient as jest.Mock;
const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const as = (role: string) => guard.mockResolvedValue({ ok: true, role, userId: "u1" });
const input = {
  title: "Roof promo",
  sourceLinks: ["https://drive.google.com/drive/folders/root"],
  includedFileIds: ["f1", "ghost"],
  presetId: null,
  settings: { aspectRatio: "9:16", targetSeconds: 30, style: null, captionStyle: null, music: true },
  instructions: null,
  referenceUrl: null,
  clientAccountId: null,
};
const resolved = {
  files: [
    { driveFileId: "f1", name: "a.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "IMAGE", folder: "" },
    { driveFileId: "f2", name: "b.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "IMAGE", folder: "" },
  ],
  skipped: [],
  firstFolderId: "root",
};

beforeEach(() => {
  jest.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma));
  db.videoProject.create.mockResolvedValue({ id: "p1" });
});

it("refuses CLIENT users everywhere", async () => {
  guard.mockResolvedValue({ ok: false, error: "Forbidden" });
  const results = await Promise.all([
    actions.previewDriveLinks(["x"]),
    actions.createVideoProject(input),
    actions.listVideoProjects(),
    actions.getVideoProject("p1"),
    actions.sendVideoMessage("p1", "hi"),
    actions.renderFinal("p1"),
    actions.setVideoProjectAllowPaid("p1", true),
    actions.archiveVideoProject("p1"),
  ]);
  for (const r of results) expect(r).toEqual({ ok: false, error: "Forbidden" });
});

it("only admins and managers can allow paid services", async () => {
  as("MEMBER");
  expect(await actions.setVideoProjectAllowPaid("p1", true)).toEqual({ ok: false, error: "Forbidden" });
  expect(db.videoProject.update).not.toHaveBeenCalled();
});

it("asks to share an unreadable folder and creates nothing", async () => {
  as("MEMBER");
  (resolveDriveLinks as jest.Mock).mockResolvedValue({ files: [], skipped: [], firstFolderId: null, error: "Share this folder with agency@x.com" });
  expect(await actions.createVideoProject(input)).toEqual({ ok: false, error: "Share this folder with agency@x.com" });
  expect(db.videoProject.create).not.toHaveBeenCalled();
});

it("keeps only included files that really resolve, then starts the first turn", async () => {
  as("MEMBER");
  (resolveDriveLinks as jest.Mock).mockResolvedValue(resolved);
  const r = await actions.createVideoProject(input);
  expect(r).toEqual({ ok: true, projectId: "p1" });
  const data = db.videoProject.create.mock.calls[0][0].data;
  expect(data.sources.create.map((s: { driveFileId: string }) => s.driveFileId)).toEqual(["f1"]);
  expect(data.outputDriveFolderId).toBe("out");
  expect(submitTurn).toHaveBeenCalledWith("p1", { userId: "u1", message: "Start the video." });
});

it("needs at least one file unless it's a website video or a client Claude can search", async () => {
  as("MEMBER");
  (resolveDriveLinks as jest.Mock).mockResolvedValue(resolved);
  expect(await actions.createVideoProject({ ...input, includedFileIds: [] })).toEqual({
    ok: false,
    error: "Pick at least one file, or a client whose Drive Claude can search",
  });
});

it("with a client that has a Drive folder: no files needed, and the folder is stored for search", async () => {
  as("MEMBER");
  (clientDriveRoot as jest.Mock).mockResolvedValue("client-root");
  const r = await actions.createVideoProject({ ...input, sourceLinks: [], includedFileIds: [], clientAccountId: "c1" });
  expect(r).toEqual({ ok: true, projectId: "p1" });
  expect(clientDriveRoot).toHaveBeenCalledWith("c1");
  const data = db.videoProject.create.mock.calls[0][0].data;
  expect(data.clientDriveFolderId).toBe("client-root");
  expect(data.sources.create).toEqual([]);
});

it("lists clients with whether their Drive can be searched", async () => {
  as("MEMBER");
  (listBlogClients as jest.Mock).mockResolvedValue([
    { id: "a", businessName: "Acme" },
    { id: "b", businessName: "Bolt" },
    { id: "c", businessName: "Cove" },
  ]);
  db.clientAccount.findMany.mockResolvedValue([
    { id: "a", clientDrive: null, project: { googleDriveFolderId: "fa" } },
    { id: "b", clientDrive: "https://drive.google.com/drive/folders/fb", project: null },
    { id: "c", clientDrive: "not a link", project: null },
  ]);
  expect(await actions.listVideoClients()).toEqual([
    { id: "a", name: "Acme", hasDrive: true },
    { id: "b", name: "Bolt", hasDrive: true },
    { id: "c", name: "Cove", hasDrive: false },
  ]);
});

it("needs a draft before the final render", async () => {
  as("MEMBER");
  db.videoVersion.count.mockResolvedValue(0);
  expect(await actions.renderFinal("p1")).toEqual({ ok: false, error: "Make a draft first" });
});

it("won't queue a final render behind a running edit", async () => {
  as("MEMBER");
  db.videoVersion.count.mockResolvedValue(1);
  db.videoProject.findUnique.mockResolvedValue({ status: "RUNNING" });
  expect(await actions.renderFinal("p1")).toEqual({ ok: false, error: "Wait for the current run to finish, then render the final" });
  expect(submitTurn).not.toHaveBeenCalled();
});

it("needs a message", async () => {
  as("MEMBER");
  expect(await actions.sendVideoMessage("p1", "   ")).toEqual({ ok: false, error: "Write a message" });
  expect(submitTurn).not.toHaveBeenCalled();
});
