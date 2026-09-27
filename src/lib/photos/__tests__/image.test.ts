import sharp from "sharp";
import * as piexif from "piexifjs";
import { dHash, hamming, optimizeImage, toPreviewJpeg, DUP_THRESHOLD } from "@/lib/photos/image";

async function gradient(w: number, h: number, flip = false): Promise<Buffer> {
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = Math.round(((flip ? w - x : x) / w) * 255);
      raw.set([v, Math.round((y * 255) / h), 128], (y * w + x) * 3);
    }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg().toBuffer();
}

describe("image", () => {
  it("dHash is stable across resizes and differs for different images", async () => {
    const a = await gradient(800, 600);
    const aSmall = await sharp(a).resize(200).toBuffer();
    const b = await gradient(800, 600, true);
    const ha = await dHash(a);
    expect(ha).toMatch(/^[0-9a-f]{16}$/);
    expect(hamming(ha, await dHash(aSmall))).toBeLessThanOrEqual(DUP_THRESHOLD);
    expect(hamming(ha, await dHash(b))).toBeGreaterThan(DUP_THRESHOLD);
  });

  it("optimizes: caps the long edge at 2048, outputs JPEG, writes GPS, drops other EXIF", async () => {
    const big = await sharp(await gradient(1200, 900))
      .resize(2400, 1800)
      .withMetadata({ exif: { IFD0: { Make: "SecretCam" } } })
      .jpeg()
      .toBuffer();
    const out = await optimizeImage(big, { lat: 33.0198, lng: -96.6989 });
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(Math.max(meta.width!, meta.height!)).toBe(2048);
    const exif = piexif.load(out.toString("binary"));
    expect(exif.GPS[piexif.GPSIFD.GPSLatitudeRef]).toBe("N");
    expect(exif.GPS[piexif.GPSIFD.GPSLongitudeRef]).toBe("W");
    expect(JSON.stringify(exif["0th"] ?? {})).not.toContain("SecretCam");
  }, 20_000);

  it("makes a preview no larger than the requested size", async () => {
    const p = await toPreviewJpeg(await gradient(3000, 1000), 1024);
    const meta = await sharp(p).metadata();
    expect(meta.width).toBe(1024);
  });
});
