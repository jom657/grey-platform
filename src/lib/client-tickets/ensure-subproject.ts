import prisma from "@/lib/prisma";

export const CLIENT_TICKET_SUBPROJECT_NAME = "Client Requests";

export const CLIENT_TICKET_COLUMNS = [
  { name: "New",         position: 0, color: "#6366f1" },
  { name: "In Review",   position: 1, color: "#f59e0b" },
  { name: "In Progress", position: 2, color: "#3b82f6" },
  { name: "Done",        position: 3, color: "#22c55e", isDone: true },
] as const;

export interface EnsureSubprojectResult {
  subprojectId: string;
  newColumnId: string;
}

// Returns the project's Client Requests subproject, creating it (with 4 seed
// columns) on first call. Always also returns the id of the "New" column
// where fresh tickets land.
export async function ensureClientRequestsSubproject(
  projectId: string,
): Promise<EnsureSubprojectResult> {
  const existing = await prisma.subproject.findFirst({
    where: { projectId, isClientRequests: true },
    include: { columns: { select: { id: true, name: true, position: true } } },
  });

  if (existing) {
    const newCol = existing.columns.find((c) => c.name === "New");
    if (!newCol) {
      throw new Error("Client Requests subproject has no landing column named 'New'");
    }
    return { subprojectId: existing.id, newColumnId: newCol.id };
  }

  return prisma.$transaction(async (tx) => {
    const sp = await tx.subproject.create({
      data: {
        projectId,
        name: CLIENT_TICKET_SUBPROJECT_NAME,
        description: "Requests submitted by client users on this project.",
        position: 1000,
        isClientRequests: true,
      },
    });

    await tx.column.createMany({
      data: CLIENT_TICKET_COLUMNS.map((c) => ({
        projectId,
        subprojectId: sp.id,
        name: c.name,
        position: c.position,
        color: c.color,
        isDone: "isDone" in c ? c.isDone : false,
      })),
    });

    // Must read through `tx` — the outer prisma client uses a different
    // connection and can't see the in-flight transaction's writes, which
    // would make this branch throw "Failed to provision" even on success.
    const fresh = await tx.subproject.findFirst({
      where: { id: sp.id },
      include: { columns: { select: { id: true, name: true, position: true } } },
    });
    const newCol = fresh?.columns.find((c) => c.name === "New");
    if (!fresh || !newCol) {
      throw new Error("Failed to provision Client Requests subproject");
    }
    return { subprojectId: fresh.id, newColumnId: newCol.id };
  });
}
