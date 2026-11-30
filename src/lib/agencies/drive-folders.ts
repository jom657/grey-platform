// Each white-label agency gets a Drive folder under the platform root, and each
// of its clients a subfolder inside it. On the platform these live in the grey
// account's Drive (PLATFORM_DRIVE_ROOT_ID), never Magnet's (spec §6.5): with no
// grey account connected, nothing is made. Folders are found by name, so calling
// these again never makes a duplicate. Best-effort: a Drive failure is logged
// and never blocks creating the agency or client.
import prisma from "@/lib/prisma";
import { ensureChildFolder } from "@/lib/google-drive";
import { getPlatformDriveClient } from "@/lib/platform/google";
import { outboundAllowed } from "@/lib/platform/outbound";

/** The agency-clients root in the grey account's Drive. Read per call (env can change in tests). */
export function platformDriveRoot(): string | null {
  return process.env.PLATFORM_DRIVE_ROOT_ID?.trim() || null;
}

/** Drive folder names can't hold slashes cleanly; keep the rest as typed. */
const folderName = (name: string) => name.replace(/[\\/]/g, "-").trim();

/** The grey Drive and the agency's folder in it, or null for the house agency / no grey account. */
async function agencyFolder(agencyId: string) {
  const agency = await prisma.agency.findUnique({
    where: { id: agencyId },
    select: { name: true, kind: true },
  });
  if (!agency || agency.kind !== "WHITE_LABEL") return null;
  const root = platformDriveRoot();
  if (!root) return null;
  // Before the token: fetching one is itself a call to Google (and can mark the
  // grey account broken), which safe mode must not make.
  if (!outboundAllowed("drive", root)) return null;
  const drive = await getPlatformDriveClient();
  if (!drive) return null;
  const id = await ensureChildFolder(root, folderName(agency.name), drive);
  return id ? { id, drive } : null;
}

/** The agency's folder id, or null for the house agency or when Drive fails. */
export async function ensureAgencyDriveFolder(agencyId: string): Promise<string | null> {
  return (await agencyFolder(agencyId))?.id ?? null;
}

/** The client's folder inside its agency's folder. Null for house clients. */
export async function ensureClientDriveFolder(clientAccountId: string): Promise<string | null> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, agencyId: true },
  });
  if (!client) return null;
  const parent = await agencyFolder(client.agencyId);
  if (!parent) return null;
  return ensureChildFolder(parent.id, folderName(client.businessName), parent.drive);
}

/** Fire and forget from create paths. */
export function queueAgencyDriveFolder(agencyId: string): void {
  void ensureAgencyDriveFolder(agencyId).catch((e) =>
    console.error("[agency-drive] agency folder failed:", e instanceof Error ? e.message : e),
  );
}

export function queueClientDriveFolder(clientAccountId: string): void {
  void ensureClientDriveFolder(clientAccountId).catch((e) =>
    console.error("[agency-drive] client folder failed:", e instanceof Error ? e.message : e),
  );
}
