// Fetch a client's logo for a video run and hand it over as a PNG (spec §4). MagnetOS
// does the fetching so the sidecar never touches the client's site. Any failure → null
// (the route answers 404 and the template uses the business-name wordmark).
import sharp from "sharp";
import { fetchFullImage } from "@/lib/photos/drive";
import type { DriveOwner } from "@/lib/platform/client-drive";
import type { FetchFn } from "@/lib/video-editor/brand-detect";
import { safeFetch } from "@/lib/video-editor/safe-fetch";

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";

/** The file id in a Google Drive share link, or null. */
export function driveFileIdFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/(^|\.)drive\.google\.com$/.test(u.hostname)) return null;
    return u.pathname.match(/\/file\/d\/([\w-]+)/)?.[1] ?? u.searchParams.get("id");
  } catch {
    return null;
  }
}

/** Read at most MAX_BYTES of the body; null when it's bigger. */
async function readCapped(res: Response): Promise<Buffer | null> {
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length <= MAX_BYTES ? buf : null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

async function download(url: string, fetchFn: FetchFn): Promise<Buffer | null> {
  const res = await safeFetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12_000) }, fetchFn);
  if (!res.ok || !/^image\//i.test(res.headers.get("content-type") ?? "")) return null;
  if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) return null;
  const buf = await readCapped(res);
  return buf?.length ? buf : null;
}

/** `owner`: the client, so a Drive logo is read with its own account (house env or grey). */
export async function fetchLogoPng(url: string, owner: DriveOwner, fetchFn: FetchFn = fetch): Promise<Buffer | null> {
  try {
    const fileId = driveFileIdFromUrl(url);
    const raw = fileId ? await fetchFullImage(fileId, owner) : await download(url, fetchFn);
    if (!raw || raw.length > MAX_BYTES) return null;
    // limitInputPixels: a small PNG can declare a huge canvas and exhaust memory.
    // Trim plain margins (many site logos sit small in a big square canvas), then size.
    const trimmed = await sharp(raw, { density: 300, limitInputPixels: MAX_PIXELS })
      .trim({ threshold: 12 })
      .png()
      .toBuffer()
      .catch(() => raw); // a logo with no margin to trim (or a flat image) stays as is
    return await sharp(trimmed, { density: 300, limitInputPixels: MAX_PIXELS })
      .resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}
