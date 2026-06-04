import prisma from "@/lib/prisma";

export const MEETING_NOTES_SUBPROJECT_NAME = "Meeting Notes";

export const MEETING_NOTES_COLUMNS = [
  { name: "New",         position: 0, color: "#6366f1" },
  { name: "In Review",   position: 1, color: "#f59e0b" },
  { name: "In Progress", position: 2, color: "#3b82f6" },
  { name: "Done",        position: 3, color: "#22c55e" },
] as const;

export interface EnsureMeetingNotesSubprojectResult {
  subprojectId: string;
  newColumnId: string;
}

// Returns the project's Meeting Notes subproject, creating it (with 4
// seed columns) on first call. Mirrors ensureEmailTasksSubproject and
// ensureClientRequestsSubproject. Position 2100 so it sits just after
// Email Tasks (2000) in the board nav.
export async function ensureMeetingNotesSubproject(
  projectId: string,
): Promise<EnsureMeetingNotesSubprojectResult> {
  const existing = await prisma.subproject.findFirst({
    where: { projectId, isMeetingNotes: true },
    include: { columns: { select: { id: true, name: true, position: true } } },
  });

  if (existing) {
    const newCol = existing.columns.find((c) => c.name === "New");
    if (!newCol) {
      throw new Error("Meeting Notes subproject has no landing column named 'New'");
    }
    return { subprojectId: existing.id, newColumnId: newCol.id };
  }

  return prisma.$transaction(async (tx) => {
    const sp = await tx.subproject.create({
      data: {
        projectId,
        name: MEETING_NOTES_SUBPROJECT_NAME,
        description: "Auto-imported meeting summaries and action items (via Cowork routine).",
        position: 2100,
        isMeetingNotes: true,
      },
    });

    await tx.column.createMany({
      data: MEETING_NOTES_COLUMNS.map((c) => ({
        projectId,
        subprojectId: sp.id,
        name: c.name,
        position: c.position,
        color: c.color,
      })),
    });

    // Read back through tx so in-flight writes are visible — same caveat
    // as the sibling Email Tasks helper.
    const fresh = await tx.subproject.findFirst({
      where: { id: sp.id },
      include: { columns: { select: { id: true, name: true, position: true } } },
    });
    const newCol = fresh?.columns.find((c) => c.name === "New");
    if (!fresh || !newCol) {
      throw new Error("Failed to provision Meeting Notes subproject");
    }
    return { subprojectId: fresh.id, newColumnId: newCol.id };
  });
}
