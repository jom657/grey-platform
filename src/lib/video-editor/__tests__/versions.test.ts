jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    videoProject: { findUnique: jest.fn() },
    videoVersion: { findFirst: jest.fn(), create: jest.fn() },
  },
}));
jest.mock("@/lib/video-editor/drive-upload", () => ({ driveFileMeta: jest.fn() }));

import prisma from "@/lib/prisma";
import { driveFileMeta } from "@/lib/video-editor/drive-upload";
import { registerVersion, versionFileName } from "@/lib/video-editor/versions";

const db = prisma as unknown as { videoProject: Record<string, jest.Mock>; videoVersion: Record<string, jest.Mock> };
const meta = driveFileMeta as jest.Mock;
const run = { id: "r1", projectId: "p1", kind: "EDIT" } as never;
const body = {
  driveFileId: "vid",
  thumbDriveFileId: "thumb",
  contactSheetDriveFileId: "sheet",
  backupDriveFileId: "zip",
  durationSec: 31.5,
  width: 1080,
  height: 1920,
  notes: "used photos 1-6",
  decisions: "- picked glass-popout",
};

beforeEach(() => {
  jest.clearAllMocks();
  db.videoProject.findUnique.mockResolvedValue({ id: "p1", outputDriveFolderId: "out" });
  db.videoVersion.findFirst.mockResolvedValue(null);
  db.videoVersion.create.mockImplementation(async ({ data }) => ({ id: "v-new", ...data }));
  meta.mockImplementation(async (id: string) => ({ id, parents: ["out"], size: id === "vid" ? "5000000" : "2000" }));
});

it("names files the house way", () => {
  expect(versionFileName("Roof promo", 3, "draft")).toBe("Roof promo v3 (draft).mp4");
  expect(versionFileName("Roof promo", 3, "final")).toBe("Roof promo v3.mp4");
  expect(versionFileName("Roof promo", 3, "thumb")).toBe("Roof promo v3.jpg");
  expect(versionFileName("Roof promo", 3, "contact_sheet")).toBe("Roof promo v3 sheet.jpg");
  expect(versionFileName("Roof promo", 3, "backup")).toBe("Roof promo v3 backup.zip");
  expect(versionFileName("a/b: c", 1, "final")).toBe("a-b- c v1.mp4");
});

it("registers numbered versions with the run's kind", async () => {
  expect(await registerVersion(run, body)).toEqual({ ok: true, versionId: "v-new" });
  expect(db.videoVersion.create.mock.calls[0][0].data).toMatchObject({ projectId: "p1", runId: "r1", number: 1, kind: "DRAFT", durationSec: 31.5 });
  db.videoVersion.findFirst.mockResolvedValue({ number: 1 });
  await registerVersion({ id: "r2", projectId: "p1", kind: "FINAL" } as never, body);
  expect(db.videoVersion.create.mock.calls[1][0].data).toMatchObject({ number: 2, kind: "FINAL" });
});

it("refuses files outside the project's output folder and writes nothing", async () => {
  meta.mockImplementation(async (id: string) => ({ id, parents: [id === "thumb" ? "elsewhere" : "out"], size: "5000000" }));
  const r = await registerVersion(run, body);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.problems).toContain("thumbDriveFileId: file is not in this project's output folder");
  expect(db.videoVersion.create).not.toHaveBeenCalled();
});

it("lists missing fields and a too-small video", async () => {
  meta.mockImplementation(async (id: string) => ({ id, parents: ["out"], size: "500" }));
  const r = await registerVersion(run, { ...body, thumbDriveFileId: "", width: 0 });
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.problems).toContain("thumbDriveFileId is required");
    expect(r.problems).toContain("width and height must be positive");
    expect(r.problems).toContain("video file is empty or too small");
  }
});

it("reports a Drive file that doesn't exist", async () => {
  meta.mockImplementation(async (id: string) => (id === "sheet" ? null : { id, parents: ["out"], size: "5000000" }));
  const r = await registerVersion(run, body);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.problems).toContain("contactSheetDriveFileId: file not found in Drive");
});
