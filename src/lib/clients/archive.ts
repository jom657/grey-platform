import { applyClientAccountPatch } from "./update";

/**
 * "Deleting" a client archives it: the normal archive path (status ARCHIVED,
 * which cancels its projects and syncs the client like any edit). Nothing is
 * re-homed or removed: projects keep their client and agency, and the
 * Project → ClientAccount foreign key restricts a hard delete anyway.
 */
export async function archiveClientAccount(id: string): Promise<void> {
  await applyClientAccountPatch(id, { status: "ARCHIVED" });
}
