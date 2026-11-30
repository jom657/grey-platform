// Drive plumbing for video editor deliveries: the sidecar PUTs renders straight to
// Google through a resumable upload session MagnetOS opens (nothing large passes
// through Railway), then MagnetOS checks the file landed in the project's folder.
import { getDriveAccessToken, getDriveClient } from "@/lib/google-drive";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function accessToken(): Promise<string> {
  const t = await getDriveAccessToken();
  if (!t) throw new Error("Google Drive is not configured");
  return t;
}

/** Trash files with this exact name in the folder, so a re-upload keeps one stable name. */
async function trashSameName(parentId: string, name: string) {
  const drive = getDriveClient();
  if (!drive) return;
  const res = await drive.files.list({
    q: `'${parentId}' in parents and name = '${esc(name)}' and trashed = false`,
    fields: "files(id)",
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  for (const f of res.data.files ?? [])
    if (f.id) await drive.files.update({ fileId: f.id, requestBody: { trashed: true }, supportsAllDrives: true });
}

/** Opens a Drive resumable upload session; returns the session URL the uploader PUTs bytes to. */
export async function createResumableUpload(parentId: string, name: string, mimeType: string, size: number): Promise<string> {
  assertOutboundAllowed("drive", parentId);
  await trashSameName(parentId, name);
  const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": mimeType,
      "X-Upload-Content-Length": String(size),
    },
    body: JSON.stringify({ name, parents: [parentId] }),
  });
  const location = res.headers.get("location");
  if (!res.ok || !location) throw new Error(`Drive refused the upload session (${res.status})`);
  return location;
}

export type DriveFileMeta = { id: string; parents: string[]; size: string | null; mimeType: string | null };

export async function driveFileMeta(fileId: string): Promise<DriveFileMeta | null> {
  const drive = getDriveClient();
  if (!drive) throw new Error("Google Drive is not configured");
  try {
    const res = await drive.files.get({ fileId, fields: "id, parents, size, mimeType", supportsAllDrives: true });
    return {
      id: res.data.id ?? fileId,
      parents: res.data.parents ?? [],
      size: res.data.size ?? null,
      mimeType: res.data.mimeType ?? null,
    };
  } catch {
    return null;
  }
}
