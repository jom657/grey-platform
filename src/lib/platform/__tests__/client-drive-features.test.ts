/**
 * @jest-environment node
 */
// Every feature that touches a client's Drive files goes through the resolver
// with that client as owner, and uses the Drive it returns: the env Drive for
// house clients, the grey account's for agency clients, nothing otherwise.
const greyFiles = {
  list: jest.fn(async () => ({ data: { files: [] } })),
  create: jest.fn(async () => ({ data: { id: "new-folder" } })),
  get: jest.fn(),
  update: jest.fn(),
};
const GREY = { files: greyFiles, permissions: { create: jest.fn() } };

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn() },
    whatsappMessage: { update: jest.fn() },
  },
}));
jest.mock("@/lib/google-drive", () => ({
  ...jest.requireActual("@/lib/google-drive"),
  getDriveClient: jest.fn(),
  getDriveAccessToken: jest.fn(),
}));
jest.mock("@/lib/platform/client-drive", () => ({
  ...jest.requireActual("@/lib/platform/client-drive"),
  getClientDrive: jest.fn(),
  clientDriveOrNull: jest.fn(),
  driveAccountFor: jest.fn(),
}));
jest.mock("@/lib/agencies/drive-folders", () => ({ ensureClientDriveFolder: jest.fn() }));
jest.mock("@/lib/whatsapp/broadcaster", () => ({ broadcastMessage: jest.fn() }));

import prisma from "@/lib/prisma";
import { getDriveAccessToken, getDriveClient } from "@/lib/google-drive";
import { clientDriveOrNull, driveAccountFor, getClientDrive } from "@/lib/platform/client-drive";
import { ensureClientDriveFolder } from "@/lib/agencies/drive-folders";
import { ensureChildFolder as photosEnsureFolder } from "@/lib/photos/drive";
import { ensureFolder as blogEnsureFolder } from "@/lib/blog/video/drive";
import { ensureOutputFolder, resultsFolderId } from "@/lib/video-editor/sources";
import { archiveWhatsappMediaToDrive } from "@/lib/whatsapp/drive-archive";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const AGENCY = { clientAccountId: "agency-client" };
const ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.OUTBOUND_MODE = "live";
  (getClientDrive as jest.Mock).mockResolvedValue({ account: "platform", drive: GREY, accessToken: async () => "grey" });
  (clientDriveOrNull as jest.Mock).mockResolvedValue({ account: "platform", drive: GREY, accessToken: async () => "grey" });
  (driveAccountFor as jest.Mock).mockResolvedValue("platform");
});
afterAll(() => {
  process.env = ENV;
});

const envUntouched = () => {
  expect(getDriveClient).not.toHaveBeenCalled();
  expect(getDriveAccessToken).not.toHaveBeenCalled();
};

it("photos: an agency client's folder is made with the grey Drive", async () => {
  expect(await photosEnsureFolder("photos", "Optimized Photos", AGENCY)).toBe("new-folder");
  expect(getClientDrive).toHaveBeenCalledWith(AGENCY, "photos");
  expect(greyFiles.create).toHaveBeenCalled();
  envUntouched();
});

it("blog video: Edited Videos folders are made with the grey Drive", async () => {
  expect(await blogEnsureFolder("root", "Media", AGENCY, true)).toBe("new-folder");
  expect(getClientDrive).toHaveBeenCalledWith(AGENCY, "root");
  envUntouched();
});

it("a refused owner stops the write before any Drive call", async () => {
  (getClientDrive as jest.Mock).mockRejectedValue(new Error("The platform Google account isn't connected"));
  await expect(photosEnsureFolder("photos", "Optimized Photos", AGENCY)).rejects.toThrow("isn't connected");
  expect(greyFiles.create).not.toHaveBeenCalled();
  envUntouched();
});

describe("video editor output folder", () => {
  it("goes in the agency client's own grey folder, never Magnet's results folder", async () => {
    (ensureClientDriveFolder as jest.Mock).mockResolvedValue("client-folder");
    greyFiles.create.mockResolvedValueOnce({ data: { id: "video-editor" } }).mockResolvedValueOnce({ data: { id: "project" } });
    expect(await ensureOutputFolder("Roof promo", AGENCY)).toBe("project");
    const parents = greyFiles.create.mock.calls.map((c: unknown[]) => (c[0] as { requestBody: { parents: string[] } }).requestBody.parents[0]);
    expect(parents).toEqual(["client-folder", "video-editor"]);
    expect(parents).not.toContain(resultsFolderId());
    envUntouched();
  });

  it("is refused when the agency client has no grey folder (no grey account)", async () => {
    (ensureClientDriveFolder as jest.Mock).mockResolvedValue(null);
    await expect(ensureOutputFolder("Roof promo", AGENCY)).rejects.toThrow("No Drive folder for this agency client");
    expect(greyFiles.create).not.toHaveBeenCalled();
    envUntouched();
  });
});

describe("WhatsApp media archive", () => {
  beforeEach(() => db.project.findUnique.mockResolvedValue({ googleDriveFolderId: "proj-folder" }));

  it("skips an agency project with no grey account and never uses the env Drive", async () => {
    (clientDriveOrNull as jest.Mock).mockResolvedValue(null);
    const fetchMock = jest.spyOn(global, "fetch");
    await archiveWhatsappMediaToDrive({ messageId: "m", whapiUrl: "https://w.test/a", mimeType: "image/png", filename: "a.png", projectId: "p" });
    expect(clientDriveOrNull).toHaveBeenCalledWith({ projectId: "p" }, "proj-folder", "wa-archive");
    expect(fetchMock).not.toHaveBeenCalled();
    envUntouched();
    fetchMock.mockRestore();
  });

  it("archives an agency project's media with the grey Drive", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(new Response("img"));
    greyFiles.list.mockResolvedValueOnce({ data: { files: [{ id: "wa-folder" }] } } as never);
    greyFiles.create.mockResolvedValueOnce({ data: { id: "file1" } });
    db.whatsappMessage.update.mockResolvedValue({ id: "m", group: { projectId: "p" }, timestamp: new Date() });
    await archiveWhatsappMediaToDrive({ messageId: "m", whapiUrl: "https://w.test/a", mimeType: "image/png", filename: "a.png", projectId: "p" });
    expect(greyFiles.create).toHaveBeenCalledWith(expect.objectContaining({ requestBody: expect.objectContaining({ parents: ["wa-folder"] }) }));
    envUntouched();
    fetchMock.mockRestore();
  });
});
