import { applyClientAccountPatch } from "./update";

/**
 * "Deleting" a client archives it: the shared edit path (status ARCHIVED, which
 * cancels its projects and mirrors into the project overview), without the
 * magnet sync. Nothing is re-homed or removed: projects keep their client and
 * agency, and the Project → ClientAccount foreign key restricts a hard delete.
 */
export async function archiveClientAccount(id: string): Promise<void> {
  await applyClientAccountPatch(id, { status: "ARCHIVED" }, { syncMagnet: false });
}
