// Video editor sources: the team pastes Drive links (folders or files); we list the
// media the agency Google account can read, apply the caps, and create each project's
// folder in the agency's "Video Editor" results folder.
import type { drive_v3 } from "googleapis";
import { ensureChildFolder } from "@/lib/google-drive";
import { ensureClientDriveFolder } from "@/lib/agencies/drive-folders";
import { assertOutboundAllowed } from "@/lib/platform/outbound";
import { DriveAccountError, driveAccountFor, getClientDrive, type DriveOwner } from "@/lib/platform/client-drive";

export type SourceKind = "VIDEO" | "IMAGE" | "AUDIO";
export type SourceFile = { driveFileId: string; name: string; mimeType: string; sizeBytes: number; kind: SourceKind; folder: string };
export type ResolveResult = {
  files: SourceFile[];
  skipped: { name: string; reason: string }[];
  firstFolderId: string | null;
  error?: string;
};

const FOLDER = "application/vnd.google-apps.folder";
const COMMON = { supportsAllDrives: true, includeItemsFromAllDrives: true } as const;

export const limits = () => ({
  maxFiles: Number(process.env.VIDEO_EDITOR_MAX_FILES ?? 200),
  maxTotal: Number(process.env.VIDEO_EDITOR_MAX_TOTAL_BYTES ?? 4 * 1024 ** 3),
  maxFile: Number(process.env.VIDEO_EDITOR_MAX_FILE_BYTES ?? 2 * 1024 ** 3),
});

export function kindOf(mimeType: string): SourceKind | null {
  if (mimeType.startsWith("image/")) return "IMAGE";
  if (mimeType.startsWith("video/")) return "VIDEO";
  if (mimeType.startsWith("audio/")) return "AUDIO";
  return null;
}

/** A Drive file/folder id from a share link (folders/<id>, file/d/<id>, open?id=<id>). */
export function driveIdFromLink(url: string): string | null {
  const m = url.trim().match(/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|file\/d\/|(?:open|uc)\?(?:.*&)?id=)([a-zA-Z0-9_-]+)/);
  return m?.[1] ?? null;
}

type DriveFile = { id?: string | null; name?: string | null; mimeType?: string | null; size?: string | null };

async function listChildren(d: drive_v3.Drive, folderId: string): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const res = await d.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: "nextPageToken, files(id, name, mimeType, size)",
      orderBy: "name",
      pageSize: 1000,
      pageToken,
      ...COMMON,
    });
    out.push(...((res.data.files ?? []) as DriveFile[]));
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
  return out;
}

// House projects read with Magnet's Google account; agency clients' with the
// platform grey account, which is what their folders must be shared with.
const shareError = (account: "house" | "platform") =>
  account === "house"
    ? `Share this folder with ${process.env.GMAIL_USER_EMAIL ?? "the agency Google account"}`
    : `Share this folder with ${process.env.PLATFORM_GOOGLE_EMAIL || "the platform Google account"}`;

/** `owner` = the project's client (null = house work). */
export async function resolveDriveLinks(urls: string[], owner: DriveOwner): Promise<ResolveResult> {
  const result: ResolveResult = { files: [], skipped: [], firstFolderId: null };
  const links = urls.map((u) => u.trim()).filter(Boolean);
  if (!links.length) return result;
  let cd;
  try {
    cd = await getClientDrive(owner, driveIdFromLink(links[0]) ?? links[0]);
  } catch (err) {
    if (err instanceof DriveAccountError) return { ...result, error: err.message };
    throw err;
  }
  const d = cd.drive;
  const candidates: { f: DriveFile; folder: string }[] = [];
  for (const raw of links) {
    const id = driveIdFromLink(raw);
    if (!id) return { ...result, files: [], error: `Not a Google Drive link: ${raw}` };
    let meta: DriveFile;
    try {
      meta = (await d.files.get({ fileId: id, fields: "id, name, mimeType, size", supportsAllDrives: true })).data as DriveFile;
    } catch {
      return { ...result, files: [], error: shareError(cd.account) };
    }
    if (meta.mimeType === FOLDER) {
      result.firstFolderId ??= id;
      for (const child of await listChildren(d, id)) {
        if (child.mimeType === FOLDER) {
          for (const grandchild of await listChildren(d, child.id!))
            if (grandchild.mimeType !== FOLDER) candidates.push({ f: grandchild, folder: child.name ?? "" });
        } else candidates.push({ f: child, folder: "" });
      }
    } else candidates.push({ f: meta, folder: "" });
  }

  // Top-level files first, then each subfolder (stable within each group).
  candidates.sort((a, b) => (a.folder === b.folder ? 0 : a.folder === "" ? -1 : b.folder === "" ? 1 : 0));
  const { maxFiles, maxTotal, maxFile } = limits();
  const seen = new Set<string>();
  let total = 0;
  for (const { f, folder } of candidates) {
    if (!f.id || !f.name || !f.mimeType || seen.has(f.id)) continue;
    seen.add(f.id);
    const kind = kindOf(f.mimeType);
    const size = Number(f.size ?? 0);
    if (!kind) result.skipped.push({ name: f.name, reason: "unsupported type" });
    else if (size > maxFile) result.skipped.push({ name: f.name, reason: "over the per-file limit" });
    else if (total + size > maxTotal) result.skipped.push({ name: f.name, reason: "over the total size limit" });
    else if (result.files.length >= maxFiles) result.skipped.push({ name: f.name, reason: `over the ${maxFiles}-file limit` });
    else {
      total += size;
      result.files.push({ driveFileId: f.id, name: f.name, mimeType: f.mimeType, sizeBytes: size, kind, folder });
    }
  }
  return result;
}

/** Always a NEW folder: two projects with the same title must never share (and overwrite) files. */
async function createFolder(d: drive_v3.Drive, parentId: string, name: string): Promise<string> {
  const res = await d.files.create({
    requestBody: { name, mimeType: FOLDER, parents: [parentId] },
    fields: "id",
    supportsAllDrives: true,
  });
  if (!res.data.id) throw new Error("Drive did not create the folder");
  return res.data.id;
}

/** The agency's "Video Editor" Drive folder; VIDEO_EDITOR_DRIVE_ROOT overrides it. */
const RESULTS_FOLDER_ID = "153xKEN33PwW56HStflpKBl99CLwAYhf-";
export const resultsFolderId = () => process.env.VIDEO_EDITOR_DRIVE_ROOT || RESULTS_FOLDER_ID;

export const AGENCY_RESULTS_FOLDER_NAME = "Video Editor";

/**
 * `<results folder>/<title>/` (a new folder per project). Source folders are never
 * written to. House work goes in Magnet's results folder; an agency client's in
 * "Video Editor" inside its own folder in the grey account's Drive.
 */
export async function ensureOutputFolder(title: string, owner: DriveOwner): Promise<string> {
  if ((await driveAccountFor(owner)) === "house") {
    assertOutboundAllowed("drive", resultsFolderId());
    return createFolder((await getClientDrive(owner, resultsFolderId())).drive, resultsFolderId(), title);
  }
  // Agency client: ensureClientDriveFolder checks OUTBOUND_MODE and the grey account itself.
  const clientAccountId = owner && "clientAccountId" in owner ? owner.clientAccountId : null;
  const clientFolder = clientAccountId ? await ensureClientDriveFolder(clientAccountId) : null;
  if (!clientFolder)
    throw new DriveAccountError("No Drive folder for this agency client (platform account not connected, or PLATFORM_DRIVE_ROOT_ID unset)", "platform");
  const cd = await getClientDrive(owner, clientFolder);
  const results = await ensureChildFolder(clientFolder, AGENCY_RESULTS_FOLDER_NAME, cd.drive);
  if (!results) throw new Error("Drive did not create the Video Editor folder");
  assertOutboundAllowed("drive", results);
  return createFolder(cd.drive, results, title);
}
