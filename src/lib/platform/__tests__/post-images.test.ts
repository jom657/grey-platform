/**
 * @jest-environment node
 */
// savePostImage (W3 Task 8): re-encode an agent's image and save it to the client's Drive for a post.
import sharp from "sharp";
import zlib from "node:zlib";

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

import { MAX_INPUT_PIXELS, PostImageError, savePostImage } from "../post-images";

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
  const out = await savePostImage("c1", { name: "image-20261210-ab12.png", mimeType: "image/png", data }, "Business Profile images", "act1");

  expect(out).toEqual({ driveFileId: "file1", publicUrl: "https://drive.google.com/uc?export=view&id=file1" });
  expect(clientDriveRoot).toHaveBeenCalledWith("c1");
  expect(ensureFolder).toHaveBeenNthCalledWith(1, "root1", "AI agents", { clientAccountId: "c1" }, false, AGENT);
  expect(ensureFolder).toHaveBeenNthCalledWith(2, "agents1", "Business Profile images", { clientAccountId: "c1" }, false, AGENT);
  const [parent, name, mime, buf, owner, opts] = uploadReplace.mock.calls[0];
  expect([parent, name, mime, owner, opts]).toEqual(["images1", "act1-image-20261210-ab12.jpg", "image/jpeg", { clientAccountId: "c1" }, AGENT]);
  const meta = await sharp(buf as Buffer).metadata();
  expect(meta.format).toBe("jpeg");
  // Fit inside 2048: the long side is cut down, the ratio kept.
  expect([meta.width, meta.height]).toEqual([2048, 1024]);
  expect(shareAnyoneReader).toHaveBeenCalledWith("file1", { clientAccountId: "c1" }, AGENT);
});

it("never enlarges a small image", async () => {
  await savePostImage("c1", { name: "small.webp", mimeType: "image/webp", data: await sharp(await png(400, 300)).webp().toBuffer() }, "Social images", "act1");
  const meta = await sharp(uploadReplace.mock.calls[0][3] as Buffer).metadata();
  expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 400, 300]);
  expect(ensureFolder.mock.calls[1][1]).toBe("Social images");
});

it("refuses gif", async () => {
  const err = await savePostImage("c1", { name: "a.gif", mimeType: "image/gif", data: Buffer.from("GIF89a") }, "Business Profile images", "act1").catch((e) => e);
  expect(err).toBeInstanceOf(PostImageError);
  expect(err.message).toBe("Only PNG, JPEG or WebP images can be posted.");
  expect(uploadReplace).not.toHaveBeenCalled();
});

it("no Drive folder throws the plain text", async () => {
  clientDriveRoot.mockResolvedValue(null);
  const err = await savePostImage("c1", { name: "a.png", mimeType: "image/png", data: await png(10, 10) }, "Business Profile images", "act1").catch((e) => e);
  expect(err).toBeInstanceOf(PostImageError);
  expect(err.message).toBe("This client has no Drive folder yet. Create it on the client's page first.");
  expect(ensureFolder).not.toHaveBeenCalled();
});

it("a failed share is best effort: the image is still returned", async () => {
  shareAnyoneReader.mockRejectedValue(new Error("403 sharing disabled"));
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const out = await savePostImage("c1", { name: "a.jpg", mimeType: "image/jpeg", data: await sharp(await png(10, 10)).jpeg().toBuffer() }, "Business Profile images", "act1");
  expect(out.driveFileId).toBe("file1");
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
});

describe("one file per action (fix round 1, I1)", () => {
  // uploadReplace as Drive behaves: a same-named file in the folder is replaced in place (same id).
  function driveByName() {
    const files = new Map<string, { id: string; bytes: Buffer }>();
    uploadReplace.mockImplementation(async (_parent: string, name: string, _mime: string, buf: Buffer) => {
      const hit = files.get(name);
      if (hit) {
        hit.bytes = buf;
        return { id: hit.id, url: `https://drive.google.com/file/d/${hit.id}/view` };
      }
      const id = `file-${files.size + 1}`;
      files.set(name, { id, bytes: buf });
      return { id, url: `https://drive.google.com/file/d/${id}/view` };
    });
    return files;
  }

  it("two actions sharing a file name get two Drive files; neither overwrites the other", async () => {
    const files = driveByName();
    const red = await png(20, 20);
    const blue = await sharp({ create: { width: 20, height: 20, channels: 3, background: { r: 0, g: 0, b: 255 } } }).png().toBuffer();
    const a = await savePostImage("c1", { name: "hero.png", mimeType: "image/png", data: red }, "Business Profile images", "actA");
    const aBytes = Buffer.from(files.get("actA-hero.jpg")!.bytes);
    const b = await savePostImage("c1", { name: "hero.png", mimeType: "image/png", data: blue }, "Business Profile images", "actB");
    expect(a.driveFileId).not.toBe(b.driveFileId);
    expect([...files.keys()].sort()).toEqual(["actA-hero.jpg", "actB-hero.jpg"]);
    // Action A's file still holds A's picture.
    expect(files.get("actA-hero.jpg")!.bytes.equals(aBytes)).toBe(true);
    expect(files.get("actB-hero.jpg")!.bytes.equals(aBytes)).toBe(false);
  });

  it("the same action retried replaces its own file", async () => {
    const files = driveByName();
    const first = await savePostImage("c1", { name: "hero.png", mimeType: "image/png", data: await png(20, 20) }, "Business Profile images", "actA");
    const again = await savePostImage("c1", { name: "hero.webp", mimeType: "image/webp", data: await sharp(await png(30, 30)).webp().toBuffer() }, "Business Profile images", "actA");
    expect(again.driveFileId).toBe(first.driveFileId);
    expect(files.size).toBe(1);
    expect((await sharp(files.get("actA-hero.jpg")!.bytes).metadata()).width).toBe(30);
  });

  it("refuses a call without an action id", async () => {
    await expect(savePostImage("c1", { name: "a.png", mimeType: "image/png", data: await png(10, 10) }, "Business Profile images", "")).rejects.toThrow(
      "savePostImage needs the action id",
    );
    expect(uploadReplace).not.toHaveBeenCalled();
  });
});

describe("the bytes are checked, not just the declared type", () => {
  it("a GIF labelled image/png is refused", async () => {
    const gif = await sharp(await png(10, 10)).gif().toBuffer();
    const err = await savePostImage("c1", { name: "a.png", mimeType: "image/png", data: gif }, "Business Profile images", "act1").catch((e) => e);
    expect(err).toBeInstanceOf(PostImageError);
    expect(err.message).toBe("Only PNG, JPEG or WebP images can be posted.");
    expect(uploadReplace).not.toHaveBeenCalled();
  });

  it("an image over the pixel limit is too large, refused from its header", async () => {
    // A PNG header claiming 10,000 x 10,000 (100 MP, over the 50 MP limit) with almost no data.
    const crcTable = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc32 = (buf: Buffer) => {
      let c = 0xffffffff;
      for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(body));
      return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(10_000, 0);
    ihdr.writeUInt32BE(10_000, 4);
    ihdr[8] = 8; // bit depth; colour type 0 (grey)
    const bomb = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", ihdr),
      chunk("IDAT", zlib.deflateSync(Buffer.alloc(10))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    expect(10_000 * 10_000).toBeGreaterThan(MAX_INPUT_PIXELS);
    const err = await savePostImage("c1", { name: "big.png", mimeType: "image/png", data: bomb }, "Business Profile images", "act1").catch((e) => e);
    expect(err).toBeInstanceOf(PostImageError);
    expect(err.message).toBe("That image is too large to post.");
    expect(ensureFolder).not.toHaveBeenCalled();
    expect(uploadReplace).not.toHaveBeenCalled();
  });
});
