import sharp from "sharp";
import * as piexif from "piexifjs";

/** dHash Hamming distance at or below this = the same photo. */
export const DUP_THRESHOLD = 8;

/** 64-bit difference hash (9x8 grayscale, compare horizontal neighbours). */
export async function dHash(buf: Buffer): Promise<string> {
  const px = await sharp(buf).rotate().grayscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
  let bits = "";
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) bits += px[y * 9 + x] > px[y * 9 + x + 1] ? "1" : "0";
  let hex = "";
  for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

export function hamming(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

function toDms(deg: number): [number, number][] {
  const abs = Math.abs(deg);
  const d = Math.floor(abs);
  const mFloat = (abs - d) * 60;
  const m = Math.floor(mFloat);
  const s = Math.round((mFloat - m) * 60 * 100);
  return [[d, 1], [m, 1], [s, 100]];
}

/**
 * Resize to a 2048px long edge, re-encode as quality-85 JPEG. sharp drops all
 * metadata by default (the camera's EXIF can hold the customer's exact
 * address), then we write ONLY the service-area GPS point.
 */
export async function optimizeImage(buf: Buffer, gps: { lat: number; lng: number }): Promise<Buffer> {
  const jpeg = await sharp(buf)
    .rotate()
    .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();
  const exif = piexif.dump({
    GPS: {
      [piexif.GPSIFD.GPSLatitudeRef]: gps.lat >= 0 ? "N" : "S",
      [piexif.GPSIFD.GPSLatitude]: toDms(gps.lat),
      [piexif.GPSIFD.GPSLongitudeRef]: gps.lng >= 0 ? "E" : "W",
      [piexif.GPSIFD.GPSLongitude]: toDms(gps.lng),
    },
  });
  return Buffer.from(piexif.insert(exif, jpeg.toString("binary")), "binary");
}

/** Downscaled JPEG for the agent to look at. */
export async function toPreviewJpeg(buf: Buffer, size: number): Promise<Buffer> {
  return sharp(buf)
    .rotate()
    .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
}
