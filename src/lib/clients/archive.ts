import prisma from "@/lib/prisma";

/**
 * "Deleting" a client archives it: the client goes to ARCHIVED and its projects
 * to CANCELED, all in one transaction. Nothing is re-homed or removed: the
 * projects keep their client and agency (the Project → ClientAccount foreign key
 * restricts a hard delete anyway). Database only, so callers decide what else
 * to sync.
 */
export async function archiveClientAccount(id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.clientAccount.update({ where: { id }, data: { status: "ARCHIVED" } });
    await tx.project.updateMany({
      where: { clientAccountId: id, status: { not: "CANCELED" } },
      data: { status: "CANCELED", endedAt: null },
    });
  });
}
