// Video editor sources: the team pastes Drive links (folders or files); we list the
// media the agency Google account can read, apply the caps, and pick where finished
// versions go (next to the source when writable, else VIDEO_EDITOR_DRIVE_ROOT).
import { getDriveClient } from "@/lib/google-drive";
import { ensureChildFolder } from "@/lib/photos/drive";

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
export const OUTPUT_FOLDER_NAME = "Edited by MagnetOS";

const limits = () => ({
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

function drive() {
  const d = getDriveClient();
  if (!d) throw new Error("Google Drive is not configured");
  return d;
}

async function listChildren(folderId: string): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const res = await drive().files.list({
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

const shareError = () => `Share this folder with ${process.env.GMAIL_USER_EMAIL ?? "the agency Google account"}`;

export async function resolveDriveLinks(urls: string[]): Promise<ResolveResult> {
  const result: ResolveResult = { files: [], skipped: [], firstFolderId: null };
  const candidates: { f: DriveFile; folder: string }[] = [];
  for (const raw of urls.map((u) => u.trim()).filter(Boolean)) {
    const id = driveIdFromLink(raw);
    if (!id) return { ...result, files: [], error: `Not a Google Drive link: ${raw}` };
    let meta: DriveFile;
    try {
      meta = (await drive().files.get({ fileId: id, fields: "id, name, mimeType, size", supportsAllDrives: true })).data as DriveFile;
    } catch {
      return { ...result, files: [], error: shareError() };
    }
    if (meta.mimeType === FOLDER) {
      result.firstFolderId ??= id;
      for (const child of await listChildren(id)) {
        if (child.mimeType === FOLDER) {
          for (const grandchild of await listChildren(child.id!))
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
async function createFolder(parentId: string, name: string): Promise<string> {
  const res = await drive().files.create({
    requestBody: { name, mimeType: FOLDER, parents: [parentId] },
    fields: "id",
    supportsAllDrives: true,
  });
  if (!res.data.id) throw new Error("Drive did not create the folder");
  return res.data.id;
}

/** `<source folder>/Edited by MagnetOS/<title>/`, else `VIDEO_EDITOR_DRIVE_ROOT/<title>/`. */
export async function ensureOutputFolder(firstFolderId: string | null, title: string): Promise<string> {
  if (firstFolderId) {
    try {
      return await createFolder(await ensureChildFolder(firstFolderId, OUTPUT_FOLDER_NAME), title);
    } catch {
      /* not writable: fall back */
    }
  }
  const root = process.env.VIDEO_EDITOR_DRIVE_ROOT;
  if (!root) throw new Error("Set VIDEO_EDITOR_DRIVE_ROOT (a Drive folder for edited videos when the source folder isn't writable)");
  return createFolder(root, title);
}
