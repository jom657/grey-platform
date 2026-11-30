jest.mock("@/lib/platform/client-drive", () => ({ clientDriveOrNull: jest.fn() }));

import { pickPostImage } from "@/lib/gbp/media";
import { clientDriveOrNull } from "@/lib/platform/client-drive";
import type { GbpAutomationConfig } from "@prisma/client";

const resolve = clientDriveOrNull as jest.Mock;
const mockDrive = () => {
  const list = jest.fn();
  const create = jest.fn().mockResolvedValue({});
  return { drive: { files: { list }, permissions: { create } }, list, create };
};

const cfg = (over: Partial<GbpAutomationConfig> = {}): GbpAutomationConfig =>
  ({ clientAccountId: "c1", postDriveFolderId: "folder1", postUsedImageFileIds: null, ...over } as unknown as GbpAutomationConfig);

beforeEach(() => jest.clearAllMocks());

it("returns null when no drive folder is configured (no Drive call)", async () => {
  const res = await pickPostImage(cfg({ postDriveFolderId: null }));
  expect(res).toBeNull();
  expect(resolve).not.toHaveBeenCalled();
});

it("returns null when the client has no Drive (env not set, or an agency with no grey account)", async () => {
  resolve.mockResolvedValue(null);
  expect(await pickPostImage(cfg())).toBeNull();
});

it("uses the client's own Drive account (house env or grey) and makes the pick public", async () => {
  const { drive, list, create } = mockDrive();
  resolve.mockResolvedValue({ account: "platform", drive });
  list.mockResolvedValue({ data: { files: [{ id: "img1" }, { id: "img2" }] } });
  const res = await pickPostImage(cfg({ postUsedImageFileIds: ["img1"] as unknown as GbpAutomationConfig["postUsedImageFileIds"] }));
  expect(resolve).toHaveBeenCalledWith({ clientAccountId: "c1" }, "folder1", "gbp-media");
  expect(res).toEqual({ driveFileId: "img2", publicUrl: "https://drive.google.com/uc?export=view&id=img2" });
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ fileId: "img2" }));
});

it("returns null when every image is already used", async () => {
  const { drive, list } = mockDrive();
  resolve.mockResolvedValue({ account: "house", drive });
  list.mockResolvedValue({ data: { files: [{ id: "img1" }] } });
  const res = await pickPostImage(cfg({ postUsedImageFileIds: ["img1"] as unknown as GbpAutomationConfig["postUsedImageFileIds"] }));
  expect(res).toBeNull();
});