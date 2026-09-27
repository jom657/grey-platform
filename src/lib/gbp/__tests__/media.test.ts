jest.mock("@/lib/google-drive", () => ({ getDriveClient: jest.fn() }));

import { pickPostImage } from "@/lib/gbp/media";
import { getDriveClient } from "@/lib/google-drive";
import type { GbpAutomationConfig } from "@prisma/client";

const mockDrive = () => {
  const list = jest.fn();
  const create = jest.fn().mockResolvedValue({});
  return { drive: { files: { list }, permissions: { create } }, list, create };
};

const cfg = (over: Partial<GbpAutomationConfig> = {}): GbpAutomationConfig =>
  ({ postDriveFolderId: "folder1", postUsedImageFileIds: null, ...over } as unknown as GbpAutomationConfig);

beforeEach(() => jest.clearAllMocks());

it("returns null when no drive folder is configured (no Drive call)", async () => {
  const res = await pickPostImage(cfg({ postDriveFolderId: null }));
  expect(res).toBeNull();
  expect(getDriveClient).not.toHaveBeenCalled();
});

it("returns null when Drive is not configured", async () => {
  (getDriveClient as jest.Mock).mockReturnValue(null);
  expect(await pickPostImage(cfg())).toBeNull();
});

it("picks the first unused image and makes it public", async () => {
  const { drive, list, create } = mockDrive();
  (getDriveClient as jest.Mock).mockReturnValue(drive);
  list.mockResolvedValue({ data: { files: [{ id: "img1" }, { id: "img2" }] } });
  const res = await pickPostImage(cfg({ postUsedImageFileIds: ["img1"] as unknown as GbpAutomationConfig["postUsedImageFileIds"] }));
  expect(res).toEqual({ driveFileId: "img2", publicUrl: "https://drive.google.com/uc?export=view&id=img2" });
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ fileId: "img2" }));
});

it("returns null when every image is already used", async () => {
  const { drive, list } = mockDrive();
  (getDriveClient as jest.Mock).mockReturnValue(drive);
  list.mockResolvedValue({ data: { files: [{ id: "img1" }] } });
  const res = await pickPostImage(cfg({ postUsedImageFileIds: ["img1"] as unknown as GbpAutomationConfig["postUsedImageFileIds"] }));
  expect(res).toBeNull();
});
