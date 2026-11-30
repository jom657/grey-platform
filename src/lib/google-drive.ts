import { google, drive_v3 } from "googleapis";
import { Readable } from "stream";
import { assertOutboundAllowed, outboundAllowed } from "@/lib/platform/outbound";

/** OAuth2 client for Google APIs (reuses the Gmail OAuth credentials). null = not configured. */
export function getGoogleOAuthClient() {
  if (!process.env.GMAIL_CLIENT_ID || !process.env.GMAIL_CLIENT_SECRET || !process.env.GMAIL_REFRESH_TOKEN) return null;
  const oauth2Client = new google.auth.OAuth2(process.env.GMAIL_CLIENT_ID, process.env.GMAIL_CLIENT_SECRET);
  oauth2Client.setCredentials({ refresh_token: process.env.GMAIL_REFRESH_TOKEN });
  return oauth2Client;
}

// Initialize OAuth2 client for Google Drive (reuses Gmail OAuth credentials)
export function getDriveClient(): drive_v3.Drive | null {
  const auth = getGoogleOAuthClient();
  return auth ? google.drive({ version: "v3", auth }) : null;
}

/** Short-lived OAuth access token for raw Drive fetches (thumbnailLink etc). */
export async function getDriveAccessToken(): Promise<string | null> {
  if (!isDriveConfigured()) return null;
  const o = new google.auth.OAuth2(process.env.GMAIL_CLIENT_ID, process.env.GMAIL_CLIENT_SECRET);
  o.setCredentials({ refresh_token: process.env.GMAIL_REFRESH_TOKEN });
  const { token } = await o.getAccessToken();
  return token ?? null;
}

/**
 * Check if Google Drive is configured (uses same credentials as Gmail)
 */
export function isDriveConfigured(): boolean {
  return !!(
    process.env.GMAIL_CLIENT_ID &&
    process.env.GMAIL_CLIENT_SECRET &&
    process.env.GMAIL_REFRESH_TOKEN
  );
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
  folderId: string
): Promise<{ valid: boolean; name?: string; error?: string }> {
  const drive = getDriveClient();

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
    if (err.code === 404) {
      return { valid: false, error: "Folder not found or not accessible" };
    }
    if (err.code === 403) {
      return {
        valid: false,
        error: "No permission to access this folder. Make sure the folder is shared with the service account.",
      };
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
  const drive = driveClient ?? getDriveClient();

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
  const drive = driveClient ?? getDriveClient();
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
  const drive = getDriveClient();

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
  const drive = driveClient ?? getDriveClient();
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

/**
 * List files in a Google Drive folder, optionally filtered by name
 */
export async function listFilesInFolder(
  folderId: string,
  searchQuery?: string
): Promise<DriveFileInfo[] | null> {
  const drive = getDriveClient();
  if (!drive) return null;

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
  const srcMeta = await drive.files.get({
    fileId: sourceFolderId,
    fields: "id, name",
    supportsAllDrives: true,
  });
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
  const drive = getDriveClient();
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
  const drive = getDriveClient();
  if (!drive) return null;

  const srcMeta = await drive.files.get({
    fileId: sourceFolderId,
    fields: "name",
    supportsAllDrives: true,
  });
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
