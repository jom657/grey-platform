// Drive delivery for blog videos (VIDEO-RULES): <client folder>/Media/Edited Videos
// (+ Thumbnails), named "<Topic> - <Client>.mp4". A same-named file has its content
// replaced so the link never changes. Nothing is made public: the folder is shared
// with the client by the team. Every call takes the files' owner: house clients use
// the env Drive, agency clients the grey account's (refused when not connected).
import { createWriteStream } from "fs";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { DRIVE_NOT_VISIBLE_MESSAGE, extractFolderIdFromUrl, isDriveNotVisibleError } from "@/lib/google-drive";
import prisma from "@/lib/prisma";
import { assertOutboundAllowed, type OutboundOpts } from "@/lib/platform/outbound";
import { getClientDrive, type DriveOwner } from "@/lib/platform/client-drive";

const FOLDER = "application/vnd.google-apps.folder";
export const GOOGLE_DOC = "application/vnd.google-apps.document";
const COMMON = { supportsAllDrives: true, includeItemsFromAllDrives: true } as const;
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function drive(owner: DriveOwner, target: string, out?: OutboundOpts) {
  return (await (out ? getClientDrive(owner, target, out) : getClientDrive(owner, target))).drive;
}

/** drive.file: a client folder someone made by hand is invisible; say so in plain words. */
async function plain<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (isDriveNotVisibleError(err)) throw new Error(DRIVE_NOT_VISIBLE_MESSAGE);
    throw err;
  }
}

/** The Drive folder id from a client row: the project's Drive folder, else the client's Drive link. */
export function driveRootOf(row: { clientDrive: string | null; project: { googleDriveFolderId: string | null } | null }): string | null {
  return row.project?.googleDriveFolderId ?? (row.clientDrive ? extractFolderIdFromUrl(row.clientDrive) : null);
}

/** The client's Drive folder: the project's Drive folder, else the client's Drive link. */
export async function clientDriveRoot(clientAccountId: string): Promise<string | null> {
  const c = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { clientDrive: true, project: { select: { googleDriveFolderId: true } } },
  });
  return c ? driveRootOf(c) : null;
}

async function childFolders(parentId: string, owner: DriveOwner, out?: OutboundOpts): Promise<{ id: string; name: string }[]> {
  const res = await (await drive(owner, parentId, out)).files.list({
    q: `'${parentId}' in parents and mimeType = '${FOLDER}' and trashed = false`,
    fields: "files(id, name)",
    pageSize: 200,
    ...COMMON,
  });
  return (res.data.files ?? []).filter((f): f is { id: string; name: string } => !!f.id && !!f.name);
}

/**
 * A child folder matched case-insensitively (or by prefix, for "Media Eclipse Roofing"), created when missing.
 * `out.reason` passes on to the outbound guard (agent deliverables, outbound.ts).
 */
export async function ensureFolder(
  parentId: string,
  name: string,
  owner: DriveOwner,
  allowPrefix = false,
  out?: OutboundOpts
): Promise<string> {
  assertOutboundAllowed("drive", parentId, out);
  const kids = await childFolders(parentId, owner, out);
  const want = name.toLowerCase();
  const hit =
    kids.find((f) => f.name.trim().toLowerCase() === want) ??
    (allowPrefix ? kids.find((f) => f.name.trim().toLowerCase().startsWith(`${want} `)) : undefined);
  if (hit) return hit.id;
  const res = await plain(
    (await drive(owner, parentId, out)).files.create({
      requestBody: { name, mimeType: FOLDER, parents: [parentId] },
      fields: "id",
      supportsAllDrives: true,
    }),
  );
  return res.data.id!;
}

/** A child folder by exact (case-insensitive) name, or null. Never creates. */
export async function findFolder(parentId: string, name: string, owner: DriveOwner): Promise<string | null> {
  const want = name.toLowerCase();
  return (await childFolders(parentId, owner)).find((f) => f.name.trim().toLowerCase() === want)?.id ?? null;
}

/** Always makes a new child folder (never matches an existing one). */
export async function createFolder(parentId: string, name: string, owner: DriveOwner): Promise<string> {
  assertOutboundAllowed("drive", parentId);
  const res = await plain(
    (await drive(owner, parentId)).files.create({
      requestBody: { name, mimeType: FOLDER, parents: [parentId] },
      fields: "id",
      supportsAllDrives: true,
    }),
  );
  return res.data.id!;
}

/** A file's id, parents and trashed flag; null when it is gone (404). */
export async function getFileMeta(fileId: string, owner: DriveOwner): Promise<{ id: string; parents: string[]; trashed: boolean } | null> {
  try {
    const res = await (await drive(owner, fileId)).files.get({ fileId, fields: "id,parents,trashed", supportsAllDrives: true });
    return { id: res.data.id ?? fileId, parents: res.data.parents ?? [], trashed: !!res.data.trashed };
  } catch (err) {
    const e = err as { code?: number | string; status?: number; response?: { status?: number } };
    if (e.code === 404 || e.status === 404 || e.response?.status === 404) return null;
    throw err;
  }
}

/** Media/Edited Videos and its Thumbnails folder under the client's root. */
export async function editedVideosFolders(root: string, owner: DriveOwner): Promise<{ videos: string; thumbnails: string }> {
  const media = await ensureFolder(root, "Media", owner, true);
  const videos = await ensureFolder(media, "Edited Videos", owner);
  return { videos, thumbnails: await ensureFolder(videos, "Thumbnails", owner) };
}

/**
 * Upload, or replace the content of a same-named file (stable link).
 * `convertTo` (a Google type such as the Doc type) makes Drive import the upload as that
 * type; `fileId` updates that file in place (content and name) instead of finding it by name.
 * `reason` passes on to the outbound guard (agent deliverables, outbound.ts).
 */
export async function uploadReplace(
  parentId: string,
  name: string,
  mimeType: string,
  buf: Buffer,
  owner: DriveOwner,
  opts: { convertTo?: string; fileId?: string } & OutboundOpts = {}
): Promise<{ id: string; url: string }> {
  const out: OutboundOpts | undefined = opts.reason ? { reason: opts.reason } : undefined;
  assertOutboundAllowed("drive", parentId, out);
  const d = await drive(owner, parentId, out);
  let prevId = opts.fileId;
  if (!prevId) {
    const existing = await d.files.list({
      q: `'${parentId}' in parents and name = '${esc(name)}' and trashed = false`,
      fields: "files(id)",
      ...COMMON,
    });
    prevId = existing.data.files?.[0]?.id ?? undefined;
  }
  const media = { mimeType, body: Readable.from(buf) };
  const id = prevId
    ? (await plain(d.files.update({ fileId: prevId, requestBody: opts.fileId ? { name } : undefined, media, fields: "id", supportsAllDrives: true }))).data.id!
    : (await plain(
        d.files.create({
          requestBody: { name, parents: [parentId], ...(opts.convertTo ? { mimeType: opts.convertTo } : {}) },
          media,
          fields: "id",
          supportsAllDrives: true,
        })
      )).data.id!;
  const url = opts.convertTo === GOOGLE_DOC ? `https://docs.google.com/document/d/${id}/edit` : `https://drive.google.com/file/d/${id}/view`;
  return { id, url };
}

/**
 * Upload a stream as a new file, or with `fileId` replace that file's content and name in place
 * (same id and link; a trashed one is restored). The stream goes to Drive as it is read, never
 * buffered, so large agent files don't sit in memory. `reason` passes on to the outbound guard;
 * `signal` aborts the Drive request.
 */
export async function uploadStream(
  parentId: string,
  name: string,
  mimeType: string,
  body: Readable,
  owner: DriveOwner,
  opts: { fileId?: string; signal?: AbortSignal } & OutboundOpts = {}
): Promise<{ id: string; url: string }> {
  const out: OutboundOpts | undefined = opts.reason ? { reason: opts.reason } : undefined;
  assertOutboundAllowed("drive", parentId, out);
  const d = await drive(owner, parentId, out);
  const media = { mimeType, body };
  // googleapis pipes media.body with .pipe(), which never passes a source error on: the caller's
  // signal is what ends a request whose stream broke or ran out of time.
  const req = opts.signal ? { signal: opts.signal } : {};
  const id = opts.fileId
    ? (await plain(d.files.update({ fileId: opts.fileId, requestBody: { name, trashed: false }, media, fields: "id", supportsAllDrives: true }, req))).data.id!
    : (await plain(d.files.create({ requestBody: { name, parents: [parentId] }, media, fields: "id", supportsAllDrives: true }, req))).data.id!;
  return { id, url: `https://drive.google.com/file/d/${id}/view` };
}

/** Rename a folder in place (same id, so links keep working). */
export async function renameFolder(folderId: string, name: string, owner: DriveOwner): Promise<void> {
  assertOutboundAllowed("drive", folderId);
  await plain((await drive(owner, folderId)).files.update({ fileId: folderId, requestBody: { name }, fields: "id", supportsAllDrives: true }));
}

/** Files (not folders) directly inside a folder. */
export async function listChildFiles(parentId: string, owner: DriveOwner): Promise<{ id: string; name: string }[]> {
  const res = await (await drive(owner, parentId)).files.list({
    q: `'${parentId}' in parents and mimeType != '${FOLDER}' and trashed = false`,
    fields: "files(id, name)",
    pageSize: 200,
    ...COMMON,
  });
  return (res.data.files ?? []).filter((f): f is { id: string; name: string } => !!f.id && !!f.name);
}

/** Move a file to the Drive trash (recoverable). `opts.reason` passes on to the outbound guard. */
export async function trashFile(fileId: string, owner: DriveOwner, opts?: OutboundOpts): Promise<void> {
  assertOutboundAllowed("drive", fileId, opts);
  await plain((await drive(owner, fileId, opts)).files.update({ fileId, requestBody: { trashed: true }, fields: "id", supportsAllDrives: true }));
}

/**
 * Let anyone with the link view a file (Google fetches post images by URL). `opts.reason` passes on
 * to the outbound guard. Throws on failure; callers treat it as best effort.
 */
export async function shareAnyoneReader(fileId: string, owner: DriveOwner, opts?: OutboundOpts): Promise<void> {
  assertOutboundAllowed("drive", fileId, opts);
  await plain(
    (await drive(owner, fileId, opts)).permissions.create({ fileId, requestBody: { type: "anyone", role: "reader" }, supportsAllDrives: true }),
  );
}

export async function downloadFile(fileId: string, owner: DriveOwner): Promise<Buffer> {
  const res = await (await drive(owner, fileId)).files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "arraybuffer" });
  return Buffer.from(res.data as unknown as ArrayBuffer);
}

/**
 * Streams a Drive file to disk (alt=media, responseType "stream"); never buffers the file, so a
 * large recording doesn't sit in memory. `reason` passes on to the outbound guard; `signal` aborts
 * the request and the write.
 */
export async function downloadToFile(
  fileId: string,
  owner: DriveOwner,
  destPath: string,
  opts: { signal?: AbortSignal } & OutboundOpts = {}
): Promise<void> {
  const out: OutboundOpts | undefined = opts.reason ? { reason: opts.reason } : undefined;
  const d = await drive(owner, fileId, out);
  const res = await d.files.get(
    { fileId, alt: "media", supportsAllDrives: true },
    { responseType: "stream", ...(opts.signal ? { signal: opts.signal } : {}) }
  );
  await pipeline(res.data as unknown as Readable, createWriteStream(destPath), opts.signal ? { signal: opts.signal } : {});
}
