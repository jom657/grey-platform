/**
 * @jest-environment node
 */
// Drive sign-ins are drive.file: the platform sees only what it created. A
// folder someone made by hand answers 404, and every feature that reads one
// says so in plain words instead of failing with Google's error or listing an
// empty folder. Folders the platform made keep working.
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { project: { findUnique: jest.fn() } } }));
jest.mock("@/lib/api-auth", () => ({
  validateApiKey: jest.fn(async () => true),
  unauthorizedResponse: jest.fn(),
}));
jest.mock("@/lib/agencies/sign-in-links", () => ({ hasWorkingGoogle: jest.fn(async () => true) }));
jest.mock("@/lib/platform/outbound", () => ({ outboundAllowed: jest.fn(() => true), assertOutboundAllowed: jest.fn() }));
const files = { get: jest.fn(), list: jest.fn(), create: jest.fn(), copy: jest.fn() };
jest.mock("@/lib/platform/client-drive", () => ({
  agencyDrive: jest.fn(async () => ({ drive: { files } })),
  DriveAccountError: class DriveAccountError extends Error {},
}));

import prisma from "@/lib/prisma";
import {
  DRIVE_NOT_VISIBLE_MESSAGE,
  copyDriveFolderTreeIfAbsent,
  isDriveNotVisibleError,
  listDriveFolder,
  uploadFileToDrive,
  validateFolderId,
} from "@/lib/google-drive";
import { GET as driveFiles } from "@/app/api/ext/projects/[projectId]/drive-files/route";

const notFound = () => Object.assign(new Error("File not found: hand-made."), { code: 404 });
const PLATFORM_FOLDER = "platform-made-folder";
const HAND_MADE = "hand-made-folder";

beforeEach(() => {
  jest.clearAllMocks();
  files.get.mockImplementation(async ({ fileId }: { fileId: string }) => {
    if (fileId === HAND_MADE) throw notFound();
    return { data: { id: fileId, name: "Client A", mimeType: "application/vnd.google-apps.folder" } };
  });
  files.list.mockResolvedValue({ data: { files: [{ id: "f1", name: "post.docx", mimeType: "text/plain" }] } });
  files.create.mockImplementation(async ({ requestBody }: { requestBody: { parents: string[] } }) => {
    if (requestBody.parents.includes(HAND_MADE)) throw notFound();
    return { data: { id: "new" } };
  });
});

it("recognises Google's answers for a file outside the grant", () => {
  expect(isDriveNotVisibleError({ code: 404 })).toBe(true);
  expect(isDriveNotVisibleError({ code: 403, errors: [{ reason: "appNotAuthorizedToFile" }] })).toBe(true);
  expect(isDriveNotVisibleError({ code: 403, errors: [{ reason: "rateLimitExceeded" }] })).toBe(false);
  expect(isDriveNotVisibleError({ code: 500 })).toBe(false);
});

it("listing a hand-made folder gives the plain message (not an empty list)", async () => {
  expect(await listDriveFolder(HAND_MADE)).toEqual({ ok: false, reason: "not_visible", error: DRIVE_NOT_VISIBLE_MESSAGE });
  expect(files.list).not.toHaveBeenCalled();
});

it("listing a folder the platform made still works", async () => {
  const r = await listDriveFolder(PLATFORM_FOLDER);
  expect(r.ok && r.files.map((f) => f.id)).toEqual(["f1"]);
});

it("linking a hand-made folder to a project is refused in plain words", async () => {
  expect(await validateFolderId(HAND_MADE)).toEqual({ valid: false, error: DRIVE_NOT_VISIBLE_MESSAGE });
  expect(await validateFolderId(PLATFORM_FOLDER)).toEqual({ valid: true, name: "Client A" });
});

it("copying a hand-made Drive template (provisioning) stops with the plain message", async () => {
  await expect(copyDriveFolderTreeIfAbsent(HAND_MADE, PLATFORM_FOLDER)).rejects.toThrow(DRIVE_NOT_VISIBLE_MESSAGE);
  expect(files.copy).not.toHaveBeenCalled();
});

it("uploading into a hand-made folder says why; into a platform folder it uploads", async () => {
  const file = { buffer: Buffer.from("x"), originalName: "a.txt", mimeType: "text/plain" };
  expect(await uploadFileToDrive(HAND_MADE, file)).toEqual({ success: false, error: DRIVE_NOT_VISIBLE_MESSAGE });
  expect(await uploadFileToDrive(PLATFORM_FOLDER, file)).toMatchObject({ success: true, fileId: "new" });
});

it("GET /api/ext/projects/:id/drive-files on a hand-made folder answers 409 with the message", async () => {
  (prisma.project.findUnique as jest.Mock).mockResolvedValue({ id: "p1", name: "P", googleDriveFolderId: HAND_MADE });
  const res = await driveFiles(new Request("https://app.test/api/ext/projects/p1/drive-files"), {
    params: Promise.resolve({ projectId: "p1" }),
  });
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ success: false, error: DRIVE_NOT_VISIBLE_MESSAGE });
});

it("validateFolderId uses the project's agency Drive login through the one resolver", async () => {
  const { agencyDrive } = jest.requireMock("@/lib/platform/client-drive") as { agencyDrive: jest.Mock };
  agencyDrive.mockClear();
  expect(await validateFolderId(PLATFORM_FOLDER, "agency_b")).toEqual({ valid: true, name: "Client A" });
  expect(agencyDrive).toHaveBeenCalledWith("agency_b");
  expect(agencyDrive).not.toHaveBeenCalledWith("agency_magnet");
});
