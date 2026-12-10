/**
 * @jest-environment node
 */
// savePostImage (W3 Task 8): re-encode an agent's image and save it to the client's Drive for a post.
import sharp from "sharp";

const clientDriveRoot = jest.fn();
const ensureFolder = jest.fn();
const uploadReplace = jest.fn();
const shareAnyoneReader = jest.fn();
jest.mock("@/lib/blog/video/drive", () => ({
  clientDriveRoot: (...a: unknown[]) => clientDriveRoot(...a),
  ensureFolder: (...a: unknown[]) => ensureFolder(...a),
  uploadReplace: (...a: unknown[]) => uploadReplace(...a),
  shareAnyoneReader: (...a: unknown[]) => shareAnyoneReader(...a),
}));
jest.mock("@/lib/blog/drive-delivery", () => ({
  NO_DRIVE_FOLDER_MESSAGE: "This client has no Drive folder yet. Create it on the client's page first.",
}));
jest.mock("@/lib/gbp/media", () => ({ driveDirectUrl: (id: string) => `https://drive.google.com/uc?export=view&id=${id}` }));

import { PostImageError, savePostImage } from "../post-images";

const AGENT = { reason: "agent-deliverable" };

async function png(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } } }).png().toBuffer();
}

beforeEach(() => {
  jest.clearAllMocks();
  clientDriveRoot.mockResolvedValue("root1");
  ensureFolder.mockImplementation(async (_parent: string, name: string) => (name === "AI agents" ? "agents1" : "images1"));
  uploadReplace.mockResolvedValue({ id: "file1", url: "https://drive.google.com/file/d/file1/view" });
  shareAnyoneReader.mockResolvedValue(undefined);
});

it("re-encodes to JPEG and uploads with agent-deliverable", async () => {
  const data = await png(3000, 1500);
  const out = await savePostImage("c1", { name: "image-20261210-ab12.png", mimeType: "image/png", data }, "Business Profile images");

  expect(out).toEqual({ driveFileId: "file1", publicUrl: "https://drive.google.com/uc?export=view&id=file1" });
  expect(clientDriveRoot).toHaveBeenCalledWith("c1");
  expect(ensureFolder).toHaveBeenNthCalledWith(1, "root1", "AI agents", { clientAccountId: "c1" }, false, AGENT);
  expect(ensureFolder).toHaveBeenNthCalledWith(2, "agents1", "Business Profile images", { clientAccountId: "c1" }, false, AGENT);
  const [parent, name, mime, buf, owner, opts] = uploadReplace.mock.calls[0];
  expect([parent, name, mime, owner, opts]).toEqual(["images1", "image-20261210-ab12.jpg", "image/jpeg", { clientAccountId: "c1" }, AGENT]);
  const meta = await sharp(buf as Buffer).metadata();
  expect(meta.format).toBe("jpeg");
  // Fit inside 2048: the long side is cut down, the ratio kept.
  expect([meta.width, meta.height]).toEqual([2048, 1024]);
  expect(shareAnyoneReader).toHaveBeenCalledWith("file1", { clientAccountId: "c1" }, AGENT);
});

it("never enlarges a small image", async () => {
  await savePostImage("c1", { name: "small.webp", mimeType: "image/webp", data: await sharp(await png(400, 300)).webp().toBuffer() }, "Social images");
  const meta = await sharp(uploadReplace.mock.calls[0][3] as Buffer).metadata();
  expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 400, 300]);
  expect(ensureFolder.mock.calls[1][1]).toBe("Social images");
});

it("refuses gif", async () => {
  const err = await savePostImage("c1", { name: "a.gif", mimeType: "image/gif", data: Buffer.from("GIF89a") }, "Business Profile images").catch((e) => e);
  expect(err).toBeInstanceOf(PostImageError);
  expect(err.message).toBe("Only PNG, JPEG or WebP images can be posted.");
  expect(uploadReplace).not.toHaveBeenCalled();
});

it("no Drive folder throws the plain text", async () => {
  clientDriveRoot.mockResolvedValue(null);
  const err = await savePostImage("c1", { name: "a.png", mimeType: "image/png", data: await png(10, 10) }, "Business Profile images").catch((e) => e);
  expect(err).toBeInstanceOf(PostImageError);
  expect(err.message).toBe("This client has no Drive folder yet. Create it on the client's page first.");
  expect(ensureFolder).not.toHaveBeenCalled();
});

it("a failed share is best effort: the image is still returned", async () => {
  shareAnyoneReader.mockRejectedValue(new Error("403 sharing disabled"));
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const out = await savePostImage("c1", { name: "a.jpg", mimeType: "image/jpeg", data: await sharp(await png(10, 10)).jpeg().toBuffer() }, "Business Profile images");
  expect(out.driveFileId).toBe("file1");
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
});
