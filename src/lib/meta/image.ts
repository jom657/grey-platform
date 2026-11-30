// The post's featured image as a JPEG Instagram accepts: at most 1440 px wide,
// padded (white) into Instagram's 4:5 to 1.91:1 range, camera metadata dropped.
import sharp from "sharp";
import { fetchFullImage } from "@/lib/photos/drive";
import type { DriveOwner } from "@/lib/platform/client-drive";

const MIN_RATIO = 0.8; // 4:5
const MAX_RATIO = 1.91;

/** Padding that brings w×h into the allowed range; odd pixel on bottom/right. */
export function padToAspect(w: number, h: number): { top: number; bottom: number; left: number; right: number } {
  const none = { top: 0, bottom: 0, left: 0, right: 0 };
  if (!w || !h) return none;
  const ratio = w / h;
  if (ratio < MIN_RATIO) {
    const extra = Math.ceil(h * MIN_RATIO) - w;
    const left = Math.floor(extra / 2);
    return { ...none, left, right: extra - left };
  }
  if (ratio > MAX_RATIO) {
    const extra = Math.ceil(w / MAX_RATIO) - h;
    const top = Math.floor(extra / 2);
    return { ...none, top, bottom: extra - top };
  }
  return none;
}

export async function featuredImageJpeg(driveFileId: string, owner: DriveOwner): Promise<Buffer> {
  const { data, info } = await sharp(await fetchFullImage(driveFileId, owner))
    .rotate()
    .resize({ width: 1440, height: 1800, fit: "inside", withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  return sharp(data)
    .extend({ ...padToAspect(info.width, info.height), background: { r: 255, g: 255, b: 255, alpha: 1 } })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();
}
