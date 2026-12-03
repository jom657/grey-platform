import type { drive_v3 } from "googleapis";
import { Readable } from "stream";
import { assertOutboundAllowed, outboundAllowed } from "@/lib/platform/outbound";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { googleClientFor } from "@/lib/agencies/google-oauth";
import { hasWorkingGoogle } from "@/lib/agencies/sign-in-links";
import { agencyDrive, DriveAccountError } from "@/lib/platform/client-drive";

// House (owner-less) Drive work: task attachments, provisioning template copies,
// project folders. It runs on the house agency's Drive login (its own GOOGLE_DRIVE
// connection, else the grey account), like any agency (Task B0). Writes keep their
// own OUTBOUND_MODE checks below.

// Drive sign-ins ask for `drive.file` only (no CASA assessment): the platform
// sees the files and folders it created itself, nothing else. A folder or file
// someone made by hand answers 404 (or 403 appNotAuthorizedToFile), and a listing
// of it comes back empty. Features that read such a folder say so in plain words
// (DRIVE_NOT_VISIBLE_MESSAGE); they never ask for a broader scope. Grants made
// before the change still carry full `drive` and keep working.

/** What a feature says when Drive can't see a folder or file the platform didn't create. */
export const DRIVE_NOT_VISIBLE_MESSAGE =
  "Can't read files the platform didn't create; move them into the client folder the platform made.";

/** Google's answer for a file outside a `drive.file` grant: 404, or 403 appNotAuthorizedToFile. */
export function isDriveNotVisibleError(error: unknown): boolean {
  const err = error as { code?: number | string; status?: number; message?: string; errors?: { reason?: string }[] } | null;
  if (!err) return false;
  const code = Number(err.code ?? err.status);
  if (code === 404) return true;
  if (code !== 403) return false;
  const reasons = (err.errors ?? []).map((e) => e.reason ?? "").join(" ");
  return /appNotAuthorizedToFile|has not granted the app|insufficientFilePermissions/i.test(`${reasons} ${err.message ?? ""}`);
}

/**
 * Whether this Drive can see the folder (or file). False = outside the grant
 * (a folder the platform didn't create); other errors propagate.
 */
export async function driveCanSee(drive: drive_v3.Drive, fileId: string): Promise<boolean> {
  try {
    await drive.files.get({ fileId, fields: "id", supportsAllDrives: true });
    return true;
  } catch (error) {
    if (isDriveNotVisibleError(error)) return false;
    throw error;
  }
}

/** An agency's Drive client (default: the house agency), or null when it has no working Drive login. */
export async function getDriveClient(agencyId: string = HOUSE_AGENCY_ID): Promise<drive_v3.Drive | null> {
  try {
    return (await agencyDrive(agencyId)).drive;
  } catch (err) {
    if (err instanceof DriveAccountError) return null;
    throw err;
  }
}

/** Whether house Drive work has a login (own CONNECTED Drive, or grey with no own row). */
export async function isDriveConfigured(): Promise<boolean> {
  return !!googleClientFor("GOOGLE_DRIVE") && (await hasWorkingGoogle(HOUSE_AGENCY_ID, "GOOGLE_DRIVE"));
}

/**
 * Extract folder ID from a Google Drive folder URL
 * Supports URLs like:
 * - https://drive.google.com/drive/folders/1MGA__bGE4N28zxP7wsIYd_y4PeapaaBX
 * - https://drive.google.com/drive/u/0/folders/1MGA__bGE4N28zxP7wsIYd_y4PeapaaBX
 */
export function extractFolderIdFromUrl(url: string): string | null {
  if (!url) return null;

  // If it's already just an ID (no URL format), return it
  if (/^[a-zA-Z0-9_-]+$/.test(url) && url.length > 20) {
    return url;
  }

  // Try to extract folder ID from URL
  const patterns = [
    /\/folders\/([a-zA-Z0-9_-]+)/,
    /[?&]id=([a-zA-Z0-9_-]+)/,
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match && match[1]) {
      return match[1];
    }
  }

  return null;
}

/**
 * Validate that a folder ID exists and is accessible
 */
export async function validateFolderId(
  folderId: string,
  agencyId: string = HOUSE_AGENCY_ID,
): Promise<{ valid: boolean; name?: string; error?: string }> {
  const drive = await getDriveClient(agencyId);

  if (!drive) {
    return { valid: false, error: "Google Drive is not configured" };
  }

  try {
    const response = await drive.files.get({
      fileId: folderId,
      fields: "id, name, mimeType",
      supportsAllDrives: true,
    });

    if (response.data.mimeType !== "application/vnd.google-apps.folder") {
      return { valid: false, error: "The specified ID is not a folder" };
    }

    return { valid: true, name: response.data.name || undefined };
  } catch (error) {
    const err = error as { code?: number; message?: string };
    // drive.file: a folder someone made by hand is invisible (404). Only the
    // platform's own folders (e.g. the client folder it created) can be used.
    if (isDriveNotVisibleError(error)) {
      return { valid: false, error: DRIVE_NOT_VISIBLE_MESSAGE };
    }
    if (err.code === 403) {
      return { valid: false, error: "No permission to access this folder." };
    }
    return {
      valid: false,
      error: err.message || "Failed to validate folder",
    };
  }
}

export interface UploadResult {
  success: boolean;
  fileId?: string;
  webViewLink?: string;
  error?: string;
}

/**
 * Upload a file to a specific Google Drive folder
 */
export async function uploadFileToDrive(
  folderId: string,
  file: {
    buffer: Buffer;
    originalName: string;
    mimeType: string;
  },
  /** Another account's Drive (the platform grey account); defaults to the house Drive. */
  driveClient?: drive_v3.Drive
): Promise<UploadResult> {
  if (!outboundAllowed("drive", folderId)) return { success: false, error: "Drive writes are off (OUTBOUND_MODE)" };
  const drive = driveClient ?? (await getDriveClient());

  if (!drive) {
    return { success: false, error: "Google Drive is not configured" };
  }

  try {
    // Convert buffer to readable stream
    const stream = new Readable();
    stream.push(file.buffer);
    stream.push(null);

    const response = await drive.files.create({
      requestBody: {
        name: file.originalName,
        parents: [folderId],
      },
      media: {
        mimeType: file.mimeType,
        body: stream,
      },
      fields: "id, webViewLink",
      supportsAllDrives: true,
    });

    return {
      success: true,
      fileId: response.data.id || undefined,
      webViewLink: response.data.webViewLink || undefined,
    };
  } catch (error) {
    const err = error as { message?: string };
    if (isDriveNotVisibleError(error)) {
      console.warn("[drive] upload refused, folder not created by the platform:", folderId);
      return { success: false, error: DRIVE_NOT_VISIBLE_MESSAGE };
    }
    console.error("Failed to upload file to Google Drive:", err);
    return {
      success: false,
      error: err.message || "Failed to upload file",
    };
  }
}

/**
 * Find-or-create a subfolder by name under a parent folder. Idempotent —
 * returns the existing folder id when one already exists (dedupes by name).
 * Returns null when Drive is not configured or the operation fails.
 */
export async function ensureChildFolder(
  parentFolderId: string,
  name: string,
  /** Another account's Drive (the platform grey account); defaults to the house Drive. */
  driveClient?: drive_v3.Drive
): Promise<string | null> {
  if (!outboundAllowed("drive", parentFolderId)) return null;
  const drive = driveClient ?? (await getDriveClient());
  if (!drive) return null;

  try {
    const escaped = name.replace(/'/g, "\\'");
    const existing = await drive.files.list({
      q: `'${parentFolderId}' in parents and name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: "files(id)",
      pageSize: 1,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    const found = existing.data.files?.[0]?.id;
    if (found) return found;

    const created = await drive.files.create({
      requestBody: {
        name,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentFolderId],
      },
      fields: "id",
      supportsAllDrives: true,
    });
    return created.data.id ?? null;
  } catch (error) {
    const err = error as { message?: string };
    if (isDriveNotVisibleError(error)) {
      // drive.file: the parent wasn't created by the platform (e.g. a hand-made PLATFORM_DRIVE_ROOT_ID).
      console.warn(`[drive] can't use folder ${parentFolderId}: ${DRIVE_NOT_VISIBLE_MESSAGE}`);
      return null;
    }
    console.error("Failed to ensure Drive child folder:", err.message);
    return null;
  }
}

/**
 * Delete a file from Google Drive
 */
export async function deleteFileFromDrive(
  fileId: string
): Promise<{ success: boolean; error?: string }> {
  if (!outboundAllowed("drive", fileId)) return { success: false, error: "Drive writes are off (OUTBOUND_MODE)" };
  const drive = await getDriveClient();

  if (!drive) {
    return { success: false, error: "Google Drive is not configured" };
  }

  try {
    await drive.files.delete({
      fileId,
    });

    return { success: true };
  } catch (error) {
    const err = error as { code?: number; message?: string };
    // If file is already deleted, consider it a success
    if (err.code === 404) {
      return { success: true };
    }
    console.error("Failed to delete file from Google Drive:", err);
    return {
      success: false,
      error: err.message || "Failed to delete file",
    };
  }
}

/**
 * Download file content from Google Drive
 * Returns the file buffer and metadata, or null if failed
 */
export async function downloadFileFromDrive(
  fileId: string,
  /** Another account's Drive (the platform grey account); defaults to the house Drive. */
  driveClient?: drive_v3.Drive
): Promise<{ buffer: Buffer; mimeType: string; name: string } | null> {
  const drive = driveClient ?? (await getDriveClient());
  if (!drive) return null;

  try {
    // Get file metadata first
    const meta = await drive.files.get({
      fileId,
      fields: "id, name, mimeType",
      supportsAllDrives: true,
    });

    // Download file content
    const response = await drive.files.get(
      { fileId, alt: "media", supportsAllDrives: true },
      { responseType: "arraybuffer" }
    );

    return {
      buffer: Buffer.from(response.data as ArrayBuffer),
      mimeType: meta.data.mimeType || "application/octet-stream",
      name: meta.data.name || fileId,
    };
  } catch (error) {
    const err = error as { code?: number; message?: string };
    console.error("Failed to download file from Google Drive:", err.message);
    return null;
  }
}

/**
 * Get the web view URL for a Google Drive file
 */
export function getDriveFileUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/view`;
}

export interface DriveFileInfo {
  id: string;
  name: string;
  mimeType: string;
  webViewLink: string;
  thumbnailLink: string | null;
  size: string;
  modifiedTime: string;
}

export type DriveFolderListing =
  | { ok: true; files: DriveFileInfo[] }
  | { ok: false; reason: "not_configured" | "not_visible" | "error"; error: string };

/**
 * List files in a Google Drive folder, optionally filtered by name, saying why
 * when it can't. Under drive.file a folder the platform didn't create would
 * list as empty, so the folder is checked first and refused in plain words
 * (DRIVE_NOT_VISIBLE_MESSAGE). Inside a platform folder only files the
 * platform put there are listed.
 */
export async function listDriveFolder(folderId: string, searchQuery?: string): Promise<DriveFolderListing> {
  const drive = await getDriveClient();
  if (!drive) return { ok: false, reason: "not_configured", error: "Google Drive is not configured" };
  try {
    if (!(await driveCanSee(drive, folderId))) {
      return { ok: false, reason: "not_visible", error: DRIVE_NOT_VISIBLE_MESSAGE };
    }
  } catch (error) {
    const err = error as { message?: string };
    console.error("Failed to read Drive folder:", err.message);
    return { ok: false, reason: "error", error: "Listing the Drive folder failed" };
  }
  const files = await listFilesInFolderWith(drive, folderId, searchQuery);
  return files ? { ok: true, files } : { ok: false, reason: "error", error: "Listing the Drive folder failed" };
}

/**
 * List files in a Google Drive folder, optionally filtered by name. Null when
 * Drive isn't set up, the folder isn't the platform's (drive.file) or listing failed.
 */
export async function listFilesInFolder(
  folderId: string,
  searchQuery?: string
): Promise<DriveFileInfo[] | null> {
  const r = await listDriveFolder(folderId, searchQuery);
  return r.ok ? r.files : null;
}

async function listFilesInFolderWith(
  drive: drive_v3.Drive,
  folderId: string,
  searchQuery?: string
): Promise<DriveFileInfo[] | null> {
  try {
    let q = `'${folderId}' in parents and trashed = false`;
    if (searchQuery) {
      // Escape single quotes in the search query
      const escaped = searchQuery.replace(/'/g, "\\'");
      q += ` and name contains '${escaped}'`;
    }

    const response = await drive.files.list({
      q,
      fields: "files(id, name, mimeType, webViewLink, thumbnailLink, size, modifiedTime)",
      orderBy: "modifiedTime desc",
      pageSize: 100,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });

    return (response.data.files || []).map((f) => ({
      id: f.id || "",
      name: f.name || "",
      mimeType: f.mimeType || "",
      webViewLink: f.webViewLink || getDriveFileUrl(f.id || ""),
      thumbnailLink: f.thumbnailLink || null,
      size: f.size || "0",
      modifiedTime: f.modifiedTime || "",
    }));
  } catch (error) {
    const err = error as { message?: string };
    console.error("Failed to list Drive folder files:", err.message);
    return null;
  }
}

/**
 * A Drive template folder's metadata. Under drive.file a template someone made
 * by hand is invisible, so the copy stops with the plain message instead of
 * Google's 404 (provisioning records it in its errors).
 */
async function templateMeta(drive: drive_v3.Drive, fileId: string, fields: string) {
  try {
    return await drive.files.get({ fileId, fields, supportsAllDrives: true });
  } catch (error) {
    if (isDriveNotVisibleError(error)) throw new Error(DRIVE_NOT_VISIBLE_MESSAGE);
    throw error;
  }
}

const MAX_TREE_DEPTH = 20;
const MAX_CHILDREN_PER_FOLDER = 1000;

/**
 * Recursively copy a Drive folder tree. Injectable drive client for testing.
 * Creates a folder mirroring `sourceFolderId` under `destParentId`, copies each
 * file (files.copy), and recurses into subfolders. Bounded by depth + child
 * count so a pathological template can't run away.
 */
export async function copyFolderTreeWith(
  drive: drive_v3.Drive,
  sourceFolderId: string,
  destParentId: string,
  depth = 0
): Promise<{ folderId: string; filesCopied: number }> {
  assertOutboundAllowed("drive", destParentId);
  const srcMeta = await templateMeta(drive, sourceFolderId, "id, name");
  const folder = await drive.files.create({
    requestBody: {
      name: srcMeta.data.name || "Copy",
      mimeType: "application/vnd.google-apps.folder",
      parents: [destParentId],
    },
    fields: "id",
    supportsAllDrives: true,
  });
  const newFolderId = folder.data.id as string;

  const listing = await drive.files.list({
    q: `'${sourceFolderId}' in parents and trashed = false`,
    fields: "files(id, name, mimeType)",
    pageSize: MAX_CHILDREN_PER_FOLDER,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  const children = listing.data.files ?? [];

  let filesCopied = 0;
  for (const child of children) {
    if (child.mimeType === "application/vnd.google-apps.folder") {
      if (depth >= MAX_TREE_DEPTH) continue; // guard — don't recurse deeper
      const sub = await copyFolderTreeWith(drive, child.id as string, newFolderId, depth + 1);
      filesCopied += sub.filesCopied;
    } else {
      await drive.files.copy({
        fileId: child.id as string,
        requestBody: { parents: [newFolderId] },
        fields: "id",
        supportsAllDrives: true,
      });
      filesCopied += 1;
    }
  }
  return { folderId: newFolderId, filesCopied };
}

/**
 * Public entry: copy a Drive template folder tree into `destParentId`.
 * Returns null when Drive isn't configured.
 */
export async function copyDriveFolderTree(
  sourceFolderId: string,
  destParentId: string
): Promise<{ folderId: string; filesCopied: number } | null> {
  const drive = await getDriveClient();
  if (!drive) return null;
  return copyFolderTreeWith(drive, sourceFolderId, destParentId);
}

/**
 * Idempotent variant: copy the source tree into `destParentId` only if a folder
 * with the same top-level name isn't already there. The copy creates a folder
 * named after the source under the destination, so an existing folder of that
 * name means a prior run already copied it — we leave it untouched instead of
 * stacking a duplicate. Returns `alreadyExisted: true` in that case. Returns
 * null when Drive isn't configured.
 */
export async function copyDriveFolderTreeIfAbsent(
  sourceFolderId: string,
  destParentId: string
): Promise<{ folderId: string; filesCopied: number; alreadyExisted: boolean } | null> {
  const drive = await getDriveClient();
  if (!drive) return null;

  const srcMeta = await templateMeta(drive, sourceFolderId, "name");
  const name = srcMeta.data.name || "";
  if (name) {
    const escaped = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const hits = await drive.files.list({
      q: `'${destParentId}' in parents and trashed = false and mimeType = 'application/vnd.google-apps.folder' and name = '${escaped}'`,
      fields: "files(id)",
      pageSize: 1,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    const existing = hits.data.files?.[0];
    if (existing?.id) {
      return { folderId: existing.id, filesCopied: 0, alreadyExisted: true };
    }
  }

  const r = await copyFolderTreeWith(drive, sourceFolderId, destParentId);
  return { ...r, alreadyExisted: false };
}
