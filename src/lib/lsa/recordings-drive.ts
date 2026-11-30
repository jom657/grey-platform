import { lsaDigits, whiteLabelLsaRows } from "./clients";
import prisma from "@/lib/prisma";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import {
  isDriveConfigured,
  ensureChildFolder,
  uploadFileToDrive,
} from "@/lib/google-drive";
import { outboundAllowed } from "@/lib/platform/outbound";

const RECORDINGS_FOLDER_NAME = "LSA Recording";

/**
 * Resolve the Drive folder where a client's LSA call recordings should be
 * archived: lsaCustomerId → magnet client → MagnetOS project → the project's
 * Drive folder → a "LSA Recording" subfolder (find-or-create).
 *
 * Returns null (silent skip) when Drive isn't configured, the magnet mapping is
 * missing, or the project has no Drive folder wired. Comma-aware: the magnet
 * `clients.lsa_customer_id` column can hold "111,222".
 */
export async function resolveLsaRecordingsFolder(
  lsaCustomerId: string
): Promise<string | null> {
  if (!isDriveConfigured()) return null;
  const id = lsaCustomerId.trim();
  if (!id) return null;

  // White-label ids are withheld from analytics, so these come from the hub.
  const whiteLabel = (await whiteLabelLsaRows()).find((r) => lsaDigits(r.lsaCustomerId) === lsaDigits(id));
  if (whiteLabel) {
    const client = await prisma.clientAccount.findUnique({
      where: { id: whiteLabel.clientAccountId },
      select: { project: { select: { googleDriveFolderId: true } } },
    });
    const folder = client?.project?.googleDriveFolderId;
    return folder ? ensureChildFolder(folder, RECORDINGS_FOLDER_NAME) : null;
  }
  if (!isMagnetConfigured()) return null;

  const rows = await magnetQuery<{ id: number }>(
    "SELECT id FROM clients WHERE $1 = ANY(string_to_array(replace(lsa_customer_id, ' ', ''), ',')) ORDER BY (client_status = false) ASC, id ASC LIMIT 1",
    [id]
  );
  const magnetClientId = rows[0]?.id;
  if (magnetClientId == null) return null;

  const project = await prisma.project.findFirst({
    where: { magnetClientId },
    select: { googleDriveFolderId: true },
  });
  const parentFolderId = project?.googleDriveFolderId;
  if (!parentFolderId) return null;

  return ensureChildFolder(parentFolderId, RECORDINGS_FOLDER_NAME);
}

/**
 * Upload one call-recording MP3 buffer to the given Drive folder. The file is
 * left PRIVATE (never anyone-viewable) — call audio is customer PII and is
 * served back to the app only through the authenticated streaming route.
 * Returns the Drive file id, or null on failure (best-effort archiving).
 */
export async function uploadCallRecording(
  folderId: string,
  messageId: string,
  buffer: Buffer
): Promise<string | null> {
  if (!outboundAllowed("drive", folderId)) return null;
  const res = await uploadFileToDrive(folderId, {
    buffer,
    originalName: `lsa-call-${messageId}.mp3`,
    mimeType: "audio/mpeg",
  });
  return res.success ? (res.fileId ?? null) : null;
}
