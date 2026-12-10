// Read-only access to one client's Drive folder, for agency agents. One agency login (or the grey
// login) can see every client's folder, so every id is walked up to the client's own root before
// any read. It never exports the Drive client and never writes, so it never calls the outbound guard.
import type { drive_v3 } from "googleapis";
import { tenantDb } from "@/lib/tenant/db";
import { isDriveNotVisibleError } from "@/lib/google-drive";
import { driveRootOf } from "@/lib/blog/video/drive";
import { agencyDrive } from "@/lib/platform/client-drive";

const FOLDER = "application/vnd.google-apps.folder";
const GOOGLE_DOC = "application/vnd.google-apps.document";
const GOOGLE_SHEET = "application/vnd.google-apps.spreadsheet";
const GOOGLE_SLIDES = "application/vnd.google-apps.presentation";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAX_DEPTH = 12;
export const DRIVE_READ_MAX_BYTES = 25 * 1024 * 1024;
const COMMON = { supportsAllDrives: true } as const;

/** Outside the client's folder, missing, trashed or not visible: one error, so ids can't be probed. */
export class DriveOutsideRootError extends Error {
  constructor() {
    super("Not in this client's Drive folder");
    this.name = "DriveOutsideRootError";
  }
}
export class DriveTooLargeError extends Error {
  constructor() {
    super("Drive file is over 25 MB");
    this.name = "DriveTooLargeError";
  }
}
/** The id is a folder inside the client's folder (read it with drive_list). */
export class DriveIsFolderError extends Error {
  constructor() {
    super("This is a Drive folder");
    this.name = "DriveIsFolderError";
  }
}
/** A Drive shortcut, form or other Google file type that can't be downloaded. */
export class DriveUnreadableTypeError extends Error {
  constructor() {
    super("This kind of Drive file can't be read");
    this.name = "DriveUnreadableTypeError";
  }
}

export type DriveEntry = { id: string; name: string; mimeType: string; size: number | null; modifiedTime: string | null; isFolder: boolean };

export async function clientDriveRootFor(agencyId: string, clientAccountId: string): Promise<string | null> {
  const row = await tenantDb(agencyId).clientAccount.findFirst({
    where: { id: clientAccountId },
    select: { clientDrive: true, project: { select: { googleDriveFolderId: true } } },
  });
  return row ? driveRootOf(row) : null;
}

const FILE_FIELDS = "id,name,mimeType,size,parents,trashed,modifiedTime";

async function getMeta(drive: drive_v3.Drive, fileId: string, fields: string): Promise<drive_v3.Schema$File> {
  try {
    return (await drive.files.get({ fileId, fields, ...COMMON })).data;
  } catch (e) {
    if (isDriveNotVisibleError(e)) throw new DriveOutsideRootError();
    throw e;
  }
}

/** The file's metadata, once its parents lead up to `rootId` within 12 levels (the root itself counts). */
async function fileInRoot(drive: drive_v3.Drive, rootId: string, fileId: string): Promise<drive_v3.Schema$File> {
  const file = await getMeta(drive, fileId, FILE_FIELDS);
  if (file.trashed) throw new DriveOutsideRootError();
  let current = file;
  for (let level = 0; level <= MAX_DEPTH; level++) {
    if (current.id === rootId) return file;
    const parent = current.parents?.[0];
    if (!parent || level === MAX_DEPTH) break;
    current = await getMeta(drive, parent, "id,parents,trashed");
  }
  throw new DriveOutsideRootError();
}

const toBuffer = (data: unknown): Buffer =>
  typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);

const escapeQuery = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

const toEntry =(f: drive_v3.Schema$File): DriveEntry => ({
  id: f.id ?? "",
  name: f.name ?? "",
  mimeType: f.mimeType ?? "",
  size: f.size ? Number(f.size) : null,
  modifiedTime: f.modifiedTime ?? null,
  isFolder: f.mimeType === FOLDER,
});

export async function listClientDriveFolder(
  agencyId: string,
  rootId: string,
  folderId: string,
  opts: { pageToken?: string; pageSize: number },
): Promise<{ entries: DriveEntry[]; nextPageToken: string | null }> {
  const { drive } = await agencyDrive(agencyId);
  const folder = await fileInRoot(drive, rootId, folderId);
  if (folder.mimeType !== FOLDER) throw new DriveOutsideRootError();
  const res = await drive.files.list({
    q: `'${escapeQuery(folderId)}' in parents and trashed = false`,
    fields: `nextPageToken,files(${FILE_FIELDS})`,
    orderBy: "folder,name",
    pageSize: opts.pageSize,
    pageToken: opts.pageToken,
    includeItemsFromAllDrives: true,
    ...COMMON,
  });
  return { entries: (res.data.files ?? []).map(toEntry), nextPageToken: res.data.nextPageToken ?? null };
}

const isTextType = (m: string) => m.startsWith("text/") || m === "application/json" || m === "application/xml" || m === "application/csv";

export async function readClientDriveFile(
  agencyId: string,
  rootId: string,
  fileId: string,
  opts: { sheetFormat: "csv" | "xlsx" },
): Promise<{ name: string; mimeType: string; text: string | null; bytes: Buffer | null }> {
  const { drive } = await agencyDrive(agencyId);
  const file = await fileInRoot(drive, rootId, fileId);
  const name = file.name ?? "file";
  const mimeType = file.mimeType ?? "application/octet-stream";
  if (mimeType === FOLDER) throw new DriveIsFolderError();
  // Shortcuts, forms, drawings and other Google types have no download: refuse before alt=media.
  const google = mimeType.startsWith("application/vnd.google-apps.");
  if (google && ![GOOGLE_DOC, GOOGLE_SHEET, GOOGLE_SLIDES].includes(mimeType)) throw new DriveUnreadableTypeError();
  if (file.size && Number(file.size) > DRIVE_READ_MAX_BYTES) throw new DriveTooLargeError();

  const exported = async (exportMime: string) =>
    toBuffer((await drive.files.export({ fileId, mimeType: exportMime }, { responseType: "arraybuffer" })).data);

  if (mimeType === GOOGLE_DOC || mimeType === GOOGLE_SLIDES) return { name, mimeType: "text/plain", text: (await exported("text/plain")).toString("utf8"), bytes: null };
  if (mimeType === GOOGLE_SHEET) {
    if (opts.sheetFormat === "xlsx") return { name, mimeType: XLSX, text: null, bytes: await exported(XLSX) };
    return { name, mimeType: "text/csv", text: (await exported("text/csv")).toString("utf8"), bytes: null };
  }
  const media = toBuffer((await drive.files.get({ fileId, alt: "media", ...COMMON }, { responseType: "arraybuffer" })).data);
  if (media.length > DRIVE_READ_MAX_BYTES) throw new DriveTooLargeError();
  if (isTextType(mimeType)) return { name, mimeType, text: media.toString("utf8"), bytes: null };
  return { name, mimeType, text: null, bytes: media };
}
