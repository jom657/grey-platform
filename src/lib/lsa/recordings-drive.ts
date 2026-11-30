import { lsaDigits, whiteLabelLsaRows } from "./clients";
import prisma from "@/lib/prisma";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import { ensureChildFolder, uploadFileToDrive } from "@/lib/google-drive";
import { outboundAllowed } from "@/lib/platform/outbound";
import { clientDriveOrNull, type DriveOwner } from "@/lib/platform/client-drive";

const RECORDINGS_FOLDER_NAME = "LSA Recording";

type LsaTarget = { owner: DriveOwner; parentFolderId: string };

/**
 * lsaCustomerId → whose client it is and the project's Drive folder. White-label
 * ids are withheld from analytics, so those come from the hub; the rest map
 * through the magnet DB. Comma-aware: `clients.lsa_customer_id` can hold "111,222".
 */
async function lsaTarget(lsaCustomerId: string): Promise<LsaTarget | null> {
  const id = lsaCustomerId.trim();
  if (!id) return null;

  const whiteLabel = (await whiteLabelLsaRows()).find((r) => lsaDigits(r.lsaCustomerId) === lsaDigits(id));
  if (whiteLabel) {
    const client = await prisma.clientAccount.findUnique({
      where: { id: whiteLabel.clientAccountId },
      select: { project: { select: { googleDriveFolderId: true } } },
    });
    const folder = client?.project?.googleDriveFolderId;
    return folder ? { owner: { clientAccountId: whiteLabel.clientAccountId }, parentFolderId: folder } : null;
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
    select: { id: true, googleDriveFolderId: true },
  });
  if (!project?.googleDriveFolderId) return null;
  return { owner: { projectId: project.id }, parentFolderId: project.googleDriveFolderId };
}

/** Whose Drive holds this LSA client's recordings (house env Drive or the grey account). */
export async function lsaDriveOwner(lsaCustomerId: string): Promise<DriveOwner> {
  return (await lsaTarget(lsaCustomerId))?.owner ?? null;
}

/**
 * Resolve the Drive folder where a client's LSA call recordings should be
 * archived: the project's Drive folder → a "LSA Recording" subfolder
 * (find-or-create), in the client's Drive account (house env Drive, or the grey
 * account for agency clients).
 *
 * Returns null (silent skip) when there's no Drive for the client, the mapping is
 * missing, or the project has no Drive folder wired.
 */
export async function resolveLsaRecordingsFolder(
  lsaCustomerId: string
): Promise<string | null> {
  const target = await lsaTarget(lsaCustomerId);
  if (!target) return null;
  const cd = await clientDriveOrNull(target.owner, target.parentFolderId, "lsa-recordings");
  if (!cd) return null;
  return ensureChildFolder(target.parentFolderId, RECORDINGS_FOLDER_NAME, cd.drive);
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
  buffer: Buffer,
  lsaCustomerId: string
): Promise<string | null> {
  if (!outboundAllowed("drive", folderId)) return null;
  const cd = await clientDriveOrNull(await lsaDriveOwner(lsaCustomerId), folderId, "lsa-recordings");
  if (!cd) return null;
  const res = await uploadFileToDrive(
    folderId,
    { buffer, originalName: `lsa-call-${messageId}.mp3`, mimeType: "audio/mpeg" },
    cd.drive
  );
  return res.success ? (res.fileId ?? null) : null;
}
