import { Readable } from "stream";
import { getDriveClient, getDriveAccessToken } from "@/lib/google-drive";
import { toPreviewJpeg } from "@/lib/photos/image";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

const FOLDER = "application/vnd.google-apps.folder";
const IMAGE_RE = /^image\/(jpeg|png|webp|heic|heif)$/;
const COMMON = { supportsAllDrives: true, includeItemsFromAllDrives: true } as const;

export type DriveImage = { id: string; name: string; mimeType: string; createdTime: string; folderPath: string };

function drive() {
  const d = getDriveClient();
  if (!d) throw new Error("Google Drive is not configured");
  return d;
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

/** Every image under `rootId` (breadth-first, `maxDepth` folder levels), skipping `excludeFolderId`. */
export async function listImagesRecursive(rootId: string, excludeFolderId: string | null, maxDepth = 4): Promise<DriveImage[]> {
  const out: DriveImage[] = [];
  const queue: { id: string; path: string; depth: number }[] = [{ id: rootId, path: "", depth: 0 }];
  while (queue.length) {
    const cur = queue.shift()!;
    let pageToken: string | undefined;
    do {
      const res = await drive().files.list({
        q: `'${cur.id}' in parents and trashed = false`,
        fields: "nextPageToken, files(id, name, mimeType, createdTime)",
        pageSize: 1000,
        pageToken,
        ...COMMON,
      });
      for (const f of res.data.files ?? []) {
        if (!f.id || !f.name || !f.mimeType) continue;
        if (f.mimeType === FOLDER) {
          if (f.id !== excludeFolderId && cur.depth < maxDepth)
            queue.push({ id: f.id, path: cur.path ? `${cur.path}/${f.name}` : f.name, depth: cur.depth + 1 });
        } else if (IMAGE_RE.test(f.mimeType)) {
          out.push({ id: f.id, name: f.name, mimeType: f.mimeType, createdTime: f.createdTime ?? "", folderPath: cur.path });
        }
      }
      pageToken = res.data.nextPageToken ?? undefined;
    } while (pageToken);
  }
  return out;
}

export async function findChildFolder(parentId: string, name: string): Promise<string | null> {
  const res = await drive().files.list({
    q: `'${parentId}' in parents and name = '${esc(name)}' and mimeType = '${FOLDER}' and trashed = false`,
    fields: "files(id)",
    ...COMMON,
  });
  return res.data.files?.[0]?.id ?? null;
}

export async function ensureChildFolder(parentId: string, name: string): Promise<string> {
  assertOutboundAllowed("drive", parentId);
  const existing = await findChildFolder(parentId, name);
  if (existing) return existing;
  const res = await drive().files.create({
    requestBody: { name, mimeType: FOLDER, parents: [parentId] },
    fields: "id",
    supportsAllDrives: true,
  });
  return res.data.id!;
}

async function authedFetch(url: string): Promise<Buffer> {
  const token = await getDriveAccessToken();
  const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error(`Drive fetch failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

async function fetchOriginal(fileId: string): Promise<Buffer> {
  const res = await drive().files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "arraybuffer" });
  return Buffer.from(res.data as unknown as ArrayBuffer);
}

/** Drive-rendered JPEG at `size` px (works for HEIC, which sharp can't decode). */
export async function fetchPreview(fileId: string, size: number): Promise<Buffer> {
  const meta = await drive().files.get({ fileId, fields: "thumbnailLink, mimeType", supportsAllDrives: true });
  const link = meta.data.thumbnailLink;
  if (link) return toPreviewJpeg(await authedFetch(link.replace(/=s\d+$/, `=s${size}`)), size);
  return toPreviewJpeg(await fetchOriginal(fileId), size);
}

/** Full-resolution bytes. HEIC/HEIF → Drive's 2048px rendition (sharp can't decode HEIC). */
export async function fetchFullImage(fileId: string): Promise<Buffer> {
  const meta = await drive().files.get({ fileId, fields: "mimeType, thumbnailLink", supportsAllDrives: true });
  if (/hei[cf]/.test(meta.data.mimeType ?? "")) {
    const link = meta.data.thumbnailLink;
    if (!link) throw new Error("HEIC photo has no Drive rendition yet");
    return authedFetch(link.replace(/=s\d+$/, "=s2048"));
  }
  return fetchOriginal(fileId);
}

/** Upload (or replace a same-named file) and share anyone-with-link so GBP can fetch it. */
export async function uploadJpeg(buf: Buffer, filename: string, parentId: string): Promise<string> {
  assertOutboundAllowed("drive", parentId);
  const existing = await drive().files.list({
    q: `'${parentId}' in parents and name = '${esc(filename)}' and trashed = false`,
    fields: "files(id)",
    ...COMMON,
  });
  const media = { mimeType: "image/jpeg", body: Readable.from(buf) };
  const prevId = existing.data.files?.[0]?.id;
  const id = prevId
    ? (await drive().files.update({ fileId: prevId, media, fields: "id", supportsAllDrives: true })).data.id!
    : (await drive().files.create({ requestBody: { name: filename, parents: [parentId] }, media, fields: "id", supportsAllDrives: true })).data.id!;
  try {
    await drive().permissions.create({ fileId: id, requestBody: { type: "anyone", role: "reader" }, supportsAllDrives: true });
  } catch {
    // Already shared or a policy blocks it — GBP will report if it can't fetch.
  }
  return id;
}
