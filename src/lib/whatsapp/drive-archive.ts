import type { drive_v3 } from "googleapis";
import prisma from "@/lib/prisma";
import { clientDriveOrNull } from "@/lib/platform/client-drive";
import { broadcastMessage } from "./broadcaster";
import { outboundAllowed } from "@/lib/platform/outbound";
import { DRIVE_NOT_VISIBLE_MESSAGE, isDriveNotVisibleError } from "@/lib/google-drive";

const WHATSAPP_SUBFOLDER_NAME = "Whatsapp Files";
const FOLDER_MIME = "application/vnd.google-apps.folder";

// In-memory cache: parent folder id → the "Whatsapp Files" subfolder id.
// Refreshed lazily if a cached id 404s (folder was moved or deleted).
const subfolderCache = new Map<string, string>();


/**
 * Finds an existing "Whatsapp Files" subfolder inside the given parent,
 * or creates one if it doesn't exist. Cached in memory per parent so
 * subsequent uploads skip the round-trip.
 */
async function getOrCreateWhatsappSubfolder(
  drive: drive_v3.Drive,
  parentFolderId: string
): Promise<string> {
  const cached = subfolderCache.get(parentFolderId);
  if (cached) {
    // Sanity-check the cached id still exists. Cheap — single get.
    try {
      await drive.files.get({
        fileId: cached,
        fields: "id",
        supportsAllDrives: true,
      });
      return cached;
    } catch {
      subfolderCache.delete(parentFolderId);
      // Fall through to re-resolve.
    }
  }

  // Escape single quotes in the folder name for the q query.
  const escapedName = WHATSAPP_SUBFOLDER_NAME.replace(/'/g, "\\'");
  const q = `'${parentFolderId}' in parents and mimeType='${FOLDER_MIME}' and name='${escapedName}' and trashed=false`;
  const list = await drive.files.list({
    q,
    fields: "files(id, name)",
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });

  const existing = list.data.files?.[0]?.id;
  if (existing) {
    subfolderCache.set(parentFolderId, existing);
    return existing;
  }

  // Create it — Drive is fine with just name + parent + folder mime.
  const created = await drive.files.create({
    requestBody: {
      name: WHATSAPP_SUBFOLDER_NAME,
      parents: [parentFolderId],
      mimeType: FOLDER_MIME,
    },
    fields: "id",
    supportsAllDrives: true,
  });
  const newId = created.data.id;
  if (!newId) throw new Error("Drive folder creation returned no id");

  subfolderCache.set(parentFolderId, newId);
  return newId;
}

// Sets file-level permission to "anyone with the link can view" so the
// chat panel img tag renders inline without an auth challenge.
async function makeAnyoneViewable(drive: drive_v3.Drive, fileId: string) {
  try {
    await drive.permissions.create({
      fileId,
      requestBody: { type: "anyone", role: "reader" },
      supportsAllDrives: true,
    });
  } catch (err) {
    console.warn(
      "[wa-archive] anyone-link permission failed (chat inline preview may not render):",
      err instanceof Error ? err.message : err
    );
  }
}

/**
 * Downloads a media file from Whapi (or any HTTP URL) and re-uploads it
 * to the project's linked Google Drive folder under a "Whatsapp Files"
 * subfolder. Whapi's own media URLs can expire on some tiers — Drive
 * gives us permanent archival.
 *
 * Fire-and-forget from the webhook handler. Failures are logged but
 * never bubble up — the caller has already saved the message and
 * broadcast with the (still valid) Whapi URL, so the user sees the
 * image either way. The Drive-hosted URL swaps in when the upload
 * completes; if it never does, the Whapi URL keeps working until it
 * expires.
 */
export async function archiveWhatsappMediaToDrive(input: {
  messageId: string;
  whapiUrl: string;
  mimeType: string;
  filename: string;
  projectId: string;
  bearerToken?: string;
}): Promise<void> {
  const { messageId, whapiUrl, mimeType, filename, projectId, bearerToken } = input;
  if (!outboundAllowed("drive", projectId)) return;

  try {
    // Resolve the project's task-attachments Drive folder. If none is
    // configured, silently skip — the Whapi URL stays as the mediaUrl.
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { googleDriveFolderId: true },
    });
    if (!project?.googleDriveFolderId) {
      console.log(
        `[wa-archive] project ${projectId} has no Drive folder — skipping archive for message ${messageId}`
      );
      return;
    }

    // House projects: env Drive. Agency clients' projects: the grey account's
    // Drive; with none connected the archive is skipped (never the env Drive).
    const cd = await clientDriveOrNull({ projectId }, project.googleDriveFolderId, "wa-archive");
    if (!cd) return;
    const drive = cd.drive;

    // Download bytes from Whapi. Whapi typically serves media over a
    // signed URL that doesn't require auth, but include bearer if given.
    const res = await fetch(whapiUrl, {
      headers: bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {},
    });
    if (!res.ok) {
      console.warn(
        `[wa-archive] Whapi download failed status=${res.status} url=${whapiUrl.slice(0, 80)}...`
      );
      return;
    }
    const bytes = Buffer.from(await res.arrayBuffer());

    // Find or create the "Whatsapp Files" subfolder inside the project's
    // main Drive folder.
    const subfolderId = await getOrCreateWhatsappSubfolder(
      drive,
      project.googleDriveFolderId
    );

    // Prefix with a compact chronological stamp so files sort by arrival
    // time in Drive. Original filename retained after the stamp.
    const now = new Date();
    const stamp =
      now.toISOString().slice(0, 19).replace(/[T:]/g, "-"); // 2026-06-16-09-53-45
    const safeName = filename.replace(/[/\\?%*:|"<>]/g, "_");
    const finalName = `${stamp}-${safeName}`;

    // Upload via a Readable stream — needed by googleapis' media body.
    const { Readable } = await import("stream");
    const stream = new Readable();
    stream.push(bytes);
    stream.push(null);

    const created = await drive.files.create({
      requestBody: { name: finalName, parents: [subfolderId] },
      media: { mimeType, body: stream },
      fields: "id, webViewLink",
      supportsAllDrives: true,
    });
    const fileId = created.data.id;
    if (!fileId) {
      console.warn("[wa-archive] Drive upload returned no fileId");
      return;
    }

    await makeAnyoneViewable(drive, fileId);

    // uc?export=view is Drive's direct-content URL — renders inline as
    // an img tag once the file is anyone-viewable.
    const directUrl = `https://drive.google.com/uc?export=view&id=${fileId}`;

    // Update the DB row and re-broadcast so open chat panels swap the
    // Whapi URL for the permanent Drive URL in place.
    const updated = await prisma.whatsappMessage.update({
      where: { id: messageId },
      data: { mediaUrl: directUrl },
      include: { group: { select: { projectId: true } } },
    });

    broadcastMessage(updated.group.projectId, {
      id: updated.id,
      senderName: updated.senderName,
      content: updated.content,
      timestamp: updated.timestamp.toISOString(),
      isTaskCreated: updated.isTaskCreated,
      isOutbound: updated.isOutbound,
      taskId: updated.taskId,
      mediaType: updated.mediaType,
      mediaUrl: updated.mediaUrl,
      mediaMimeType: updated.mediaMimeType,
      mediaFilename: updated.mediaFilename,
    });

    console.log(
      `[wa-archive] archived message ${messageId} to Drive fileId=${fileId} in Whatsapp Files/`
    );
  } catch (err) {
    if (isDriveNotVisibleError(err)) {
      // drive.file: the project's Drive folder wasn't created by the platform.
      console.warn(`[wa-archive] project ${projectId}: ${DRIVE_NOT_VISIBLE_MESSAGE} Whapi URL stays as mediaUrl.`);
      return;
    }
    console.error(
      "[wa-archive] unexpected failure — Whapi URL stays as mediaUrl:",
      err instanceof Error ? err.message : err
    );
  }
}
