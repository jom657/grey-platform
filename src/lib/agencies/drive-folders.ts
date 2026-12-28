// Each agency gets a Drive folder under the platform root, and each of its
// clients a folder (with the standard layout) inside it. Since drive.file the
// platform builds these itself: this file is a thin, best-effort wrapper over
// src/lib/provisioning/drive-tree.ts, which picks the agency's Drive login
// (own Drive where allowed, else the grey account; none → nothing), stores the
// ids and never duplicates a folder. A Drive failure is logged and never blocks
// creating the agency or client.
import prisma from "@/lib/prisma";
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

/** Clients handled per call: each one is several Drive requests, so the page asks again until none are left. */
export const MISSING_FOLDER_BATCH = 5;

export type MissingFoldersResult = {
  /** Clients that now have a folder. */
  created: number;
  /** Their ids, so the page can show them as done before it reloads. */
  createdIds: string[];
  failed: { id: string; name: string; error: string }[];
  /** Clients still without a folder after this call (not counting failed or skipped ones). */
  remaining: number;
  /** Set when nothing can be created for this agency at all (no working Drive login). */
  stopped: string | null;
};

/**
 * Create the Drive folder for this agency's active clients that have none
 * (clients added before folders were created automatically, or while Drive was
 * down). One small batch per call, oldest first; `skipIds` are clients that
 * already failed in this run, so the caller's next call moves on. Uses the same
 * idempotent builder as client creation, so a re-run never duplicates a folder.
 */
export async function createMissingClientFolders(
  agencyId: string,
  opts: { skipIds?: string[] } = {},
): Promise<MissingFoldersResult> {
  const skip = opts.skipIds ?? [];
  const where = {
    agencyId,
    status: "ACTIVE" as const,
    OR: [{ clientDrive: null }, { clientDrive: "" }],
    ...(skip.length ? { id: { notIn: skip } } : {}),
  };
  const clients = await prisma.clientAccount.findMany({
    where,
    select: { id: true, businessName: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MISSING_FOLDER_BATCH,
  });

  const out: MissingFoldersResult = { created: 0, createdIds: [], failed: [], remaining: 0, stopped: null };
  for (const c of clients) {
    try {
      const r = await ensureClientDriveTreeForClient(c.id);
      if (r.ok) {
        out.created++;
        out.createdIds.push(c.id);
      }
      else if (r.reason === "no_drive") {
        // Every other client of this agency would be refused the same way.
        out.stopped = r.error;
        break;
      } else out.failed.push({ id: c.id, name: c.businessName, error: r.error });
    } catch (e) {
      console.error("[agency-drive] missing folder failed:", e instanceof Error ? e.message : e);
      out.failed.push({ id: c.id, name: c.businessName, error: e instanceof Error ? e.message : "Drive folder setup failed" });
    }
  }
  if (!out.stopped) {
    const failedIds = out.failed.map((f) => f.id);
    const notIn = [...skip, ...failedIds];
    out.remaining = await prisma.clientAccount.count({ where: { ...where, ...(notIn.length ? { id: { notIn } } : {}) } });
  }
  return out;
}
