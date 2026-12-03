import { clientDriveOrNull } from "@/lib/platform/client-drive";
import type { GbpAutomationConfig } from "@prisma/client";
import { outboundAllowed } from "@/lib/platform/outbound";
import { DRIVE_NOT_VISIBLE_MESSAGE, driveCanSee } from "@/lib/google-drive";

/** Drive's direct-content URL — Google fetches this when creating a post/media. */
export function driveDirectUrl(fileId: string): string {
  return `https://drive.google.com/uc?export=view&id=${fileId}`;
}

function usedIds(config: GbpAutomationConfig): Set<string> {
  const raw = config.postUsedImageFileIds;
  return new Set(
    Array.isArray(raw) ? (raw as unknown[]).filter((x): x is string => typeof x === "string") : []
  );
}

/**
 * Pick the oldest unused image from the client's Drive folder, set it
 * anyone-with-link viewable, and return its file id + a direct-content URL.
 * Returns null when there is no folder, no Drive, or no unused image left —
 * the caller then falls back to the approval queue (never a text-only post).
 */
export async function pickPostImage(
  config: GbpAutomationConfig
): Promise<{ driveFileId: string; publicUrl: string } | null> {
  if (!config.postDriveFolderId) return null;
  if (!outboundAllowed("drive", config.postDriveFolderId)) return null;
  // House clients: env Drive. Agency clients: the grey account's Drive, or nothing.
  const cd = await clientDriveOrNull({ clientAccountId: config.clientAccountId }, config.postDriveFolderId, "gbp-media");
  if (!cd) return null;
  const drive = cd.drive;

  // drive.file: a folder someone made by hand lists as empty. Say why, then fall
  // back to the approval queue like any other "no image".
  if (!(await driveCanSee(drive, config.postDriveFolderId))) {
    console.warn(`[gbp-media] post image folder ${config.postDriveFolderId}: ${DRIVE_NOT_VISIBLE_MESSAGE}`);
    return null;
  }

  const used = usedIds(config);
  const res = await drive.files.list({
    q: `'${config.postDriveFolderId}' in parents and mimeType contains 'image/' and trashed = false`,
    fields: "files(id, name, createdTime)",
    orderBy: "createdTime",
    pageSize: 100,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  const files = res.data.files ?? [];
  const pick = files.find((f) => f.id && !used.has(f.id));
  if (!pick?.id) return null;

  try {
    await drive.permissions.create({
      fileId: pick.id,
      requestBody: { type: "anyone", role: "reader" },
      supportsAllDrives: true,
    });
  } catch {
    // Best-effort — if the file is already shared Google can still fetch it.
  }

  return { driveFileId: pick.id, publicUrl: driveDirectUrl(pick.id) };
}
