// Drive delivery for blog videos (VIDEO-RULES): <client folder>/Media/Edited Videos
// (+ Thumbnails), named "<Topic> - <Client>.mp4". A same-named file has its content
// replaced so the link never changes. Nothing is made public: the folder is shared
// with the client by the team.
import { Readable } from "stream";
import { getDriveClient, extractFolderIdFromUrl } from "@/lib/google-drive";
import prisma from "@/lib/prisma";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

const FOLDER = "application/vnd.google-apps.folder";
const COMMON = { supportsAllDrives: true, includeItemsFromAllDrives: true } as const;
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

function drive() {
  const d = getDriveClient();
  if (!d) throw new Error("Google Drive is not configured");
  return d;
}

/** The client's Drive folder: the project's Drive folder, else the client's Drive link. */
export async function clientDriveRoot(clientAccountId: string): Promise<string | null> {
  const c = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { clientDrive: true, project: { select: { googleDriveFolderId: true } } },
  });
  return c?.project?.googleDriveFolderId ?? (c?.clientDrive ? extractFolderIdFromUrl(c.clientDrive) : null);
}

async function childFolders(parentId: string): Promise<{ id: string; name: string }[]> {
  const res = await drive().files.list({
    q: `'${parentId}' in parents and mimeType = '${FOLDER}' and trashed = false`,
    fields: "files(id, name)",
    pageSize: 200,
    ...COMMON,
  });
  return (res.data.files ?? []).filter((f): f is { id: string; name: string } => !!f.id && !!f.name);
}

/** A child folder matched case-insensitively (or by prefix, for "Media Eclipse Roofing"), created when missing. */
export async function ensureFolder(parentId: string, name: string, allowPrefix = false): Promise<string> {
  assertOutboundAllowed("drive", parentId);
  const kids = await childFolders(parentId);
  const want = name.toLowerCase();
  const hit =
    kids.find((f) => f.name.trim().toLowerCase() === want) ??
    (allowPrefix ? kids.find((f) => f.name.trim().toLowerCase().startsWith(`${want} `)) : undefined);
  if (hit) return hit.id;
  const res = await drive().files.create({ requestBody: { name, mimeType: FOLDER, parents: [parentId] }, fields: "id", supportsAllDrives: true });
  return res.data.id!;
}

/** Media/Edited Videos and its Thumbnails folder under the client's root. */
export async function editedVideosFolders(root: string): Promise<{ videos: string; thumbnails: string }> {
  const media = await ensureFolder(root, "Media", true);
  const videos = await ensureFolder(media, "Edited Videos");
  return { videos, thumbnails: await ensureFolder(videos, "Thumbnails") };
}

/** Upload, or replace the content of a same-named file (stable link). */
export async function uploadReplace(parentId: string, name: string, mimeType: string, buf: Buffer): Promise<{ id: string; url: string }> {
  assertOutboundAllowed("drive", parentId);
  const existing = await drive().files.list({
    q: `'${parentId}' in parents and name = '${esc(name)}' and trashed = false`,
    fields: "files(id)",
    ...COMMON,
  });
  const media = { mimeType, body: Readable.from(buf) };
  const prevId = existing.data.files?.[0]?.id;
  const id = prevId
    ? (await drive().files.update({ fileId: prevId, media, fields: "id", supportsAllDrives: true })).data.id!
    : (await drive().files.create({ requestBody: { name, parents: [parentId] }, media, fields: "id", supportsAllDrives: true })).data.id!;
  return { id, url: `https://drive.google.com/file/d/${id}/view` };
}

export async function downloadFile(fileId: string): Promise<Buffer> {
  const res = await drive().files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "arraybuffer" });
  return Buffer.from(res.data as unknown as ArrayBuffer);
}
