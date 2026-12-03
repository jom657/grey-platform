// Each agency gets a Drive folder under the platform root, and each of its
// clients a folder (with the standard layout) inside it. Since drive.file the
// platform builds these itself: this file is a thin, best-effort wrapper over
// src/lib/provisioning/drive-tree.ts, which picks the agency's Drive login
// (own Drive where allowed, else the grey account; none → nothing), stores the
// ids and never duplicates a folder. A Drive failure is logged and never blocks
// creating the agency or client.
import { ensureAgencyDriveFolder as ensureAgencyFolder, ensureClientDriveTreeForClient } from "@/lib/provisioning/drive-tree";

/** The agency's folder id, or null when Drive is off, refused or fails. */
export async function ensureAgencyDriveFolder(agencyId: string): Promise<string | null> {
  return ensureAgencyFolder(agencyId);
}

/**
 * The client's folder inside its agency's folder, or null when it can't be
 * made. An existing link the login can't see is kept (null here); the project
 * Drive panel's "Create platform folder" replaces it.
 */
export async function ensureClientDriveFolder(clientAccountId: string): Promise<string | null> {
  const r = await ensureClientDriveTreeForClient(clientAccountId);
  if (r.ok) return r.folderId;
  console.warn(`[agency-drive] client folder skipped (${r.reason}): ${r.error}`);
  return null;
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
