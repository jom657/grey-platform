import prisma from "@/lib/prisma";

export const EMAIL_TASKS_SUBPROJECT_NAME = "Email Tasks";

export const EMAIL_TASK_COLUMNS = [
  { name: "New",         position: 0, color: "#6366f1" },
  { name: "In Review",   position: 1, color: "#f59e0b" },
  { name: "In Progress", position: 2, color: "#3b82f6" },
  { name: "Done",        position: 3, color: "#22c55e" },
] as const;

export interface EnsureSubprojectResult {
  subprojectId: string;
  newColumnId: string;
}

// Returns the project's Email Tasks subproject, creating it (with 4 seed
// columns) on first call. Always also returns the id of the "New" column
// where fresh imported tasks land. Mirrors the Client Requests helper.
export async function ensureEmailTasksSubproject(
  projectId: string,
): Promise<EnsureSubprojectResult> {
  const existing = await prisma.subproject.findFirst({
    where: { projectId, isEmailTasks: true },
    include: { columns: { select: { id: true, name: true, position: true } } },
  });

  if (existing) {
    const newCol = existing.columns.find((c) => c.name === "New");
    if (!newCol) {
      throw new Error("Email Tasks subproject has no landing column named 'New'");
    }
    return { subprojectId: existing.id, newColumnId: newCol.id };
  }

  return prisma.$transaction(async (tx) => {
    const sp = await tx.subproject.create({
      data: {
        projectId,
        name: EMAIL_TASKS_SUBPROJECT_NAME,
        description: "Auto-imported tasks from the company inbox (via Cowork routine).",
        position: 2000,
        isEmailTasks: true,
      },
    });

    await tx.column.createMany({
      data: EMAIL_TASK_COLUMNS.map((c) => ({
        projectId,
        subprojectId: sp.id,
        name: c.name,
        position: c.position,
        color: c.color,
      })),
    });

    // Read back through tx (not outer prisma) so the in-flight transaction's
    // writes are visible — same caveat as client-tickets/ensure-subproject.ts.
    const fresh = await tx.subproject.findFirst({
      where: { id: sp.id },
      include: { columns: { select: { id: true, name: true, position: true } } },
    });
    const newCol = fresh?.columns.find((c) => c.name === "New");
    if (!fresh || !newCol) {
      throw new Error("Failed to provision Email Tasks subproject");
    }
    return { subprojectId: fresh.id, newColumnId: newCol.id };
  });
}
