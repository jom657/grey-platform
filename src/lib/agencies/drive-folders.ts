// Each white-label agency gets a Drive folder under the white-label root, and
// each of its clients a subfolder inside it. Folders are found by name, so
// calling these again never makes a duplicate. Best-effort: a Drive failure is
// logged and never blocks creating the agency or client.
import prisma from "@/lib/prisma";
import { ensureChildFolder } from "@/lib/google-drive";

/** "Whitelable" folder in the team Drive. */
export const WHITE_LABEL_DRIVE_ROOT =
  process.env.WHITE_LABEL_DRIVE_FOLDER_ID || "17ynh3vDLO1UqdpBEt4CL1xLdrnSPYp5G";

/** Drive folder names can't hold slashes cleanly; keep the rest as typed. */
const folderName = (name: string) => name.replace(/[\\/]/g, "-").trim();

/** The agency's folder id, or null for the house agency or when Drive fails. */
export async function ensureAgencyDriveFolder(agencyId: string): Promise<string | null> {
  const agency = await prisma.agency.findUnique({
    where: { id: agencyId },
    select: { name: true, kind: true },
  });
  if (!agency || agency.kind !== "WHITE_LABEL") return null;
  return ensureChildFolder(WHITE_LABEL_DRIVE_ROOT, folderName(agency.name));
}

/** The client's folder inside its agency's folder. Null for house clients. */
export async function ensureClientDriveFolder(clientAccountId: string): Promise<string | null> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, agencyId: true },
  });
  if (!client) return null;
  const agencyFolder = await ensureAgencyDriveFolder(client.agencyId);
  if (!agencyFolder) return null;
  return ensureChildFolder(agencyFolder, folderName(client.businessName));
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
