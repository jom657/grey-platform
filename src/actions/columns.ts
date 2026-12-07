"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  StructureError,
  createColumnIn,
  deleteColumnChecked,
  reorderColumnsIn,
  setColumnDoneIn,
  updateColumnIn,
} from "@/lib/projects/structure";

export interface ColumnState {
  error?: string;
  success?: boolean;
}

// The structural writes live in src/lib/projects/structure.ts (shared with the portal). The team
// keeps today's rules: any Done column may go (keepOneDone false), a column is added last, and a
// column with tasks is refused with the team's own message (checked here first).
function structureError(e: unknown, fallback: string): ColumnState {
  return { error: e instanceof StructureError ? e.message : fallback };
}

/** Access is checked on the form's projectId, so the sub-project must be one of that project's. */
async function subprojectInProject(subprojectId: string, projectId: string): Promise<boolean> {
  const sub = await prisma.subproject.findFirst({
    where: { id: subprojectId, projectId },
    select: { id: true },
  });
  return !!sub;
}

export async function createColumn(
  _prevState: ColumnState,
  formData: FormData
): Promise<ColumnState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  const projectId = formData.get("projectId") as string;
  const subprojectId = formData.get("subprojectId") as string;
  const name = formData.get("name") as string;
  const color = formData.get("color") as string;

  if (!projectId) {
    return { error: "Project ID is required" };
  }

  if (!subprojectId) {
    return { error: "Subproject ID is required" };
  }

  if (!name || name.trim().length === 0) {
    return { error: "Column name is required" };
  }

  try {
    // Check if user has access to this project
    const project = await prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [
          { ownerId: session.user.id },
          { members: { some: { id: session.user.id } } },
        ],
      },
    });

    if (!project) {
      return { error: "Project not found or access denied" };
    }

    if (!(await subprojectInProject(subprojectId, projectId))) {
      return { error: "Project not found or access denied" };
    }

    await createColumnIn(prisma, subprojectId, name, {
      color: color || "#6366f1",
      placement: "end",
    });

    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/${subprojectId}`);
    return { success: true };
  } catch (e) {
    return structureError(e, "Failed to create column");
  }
}

export async function deleteColumn(columnId: string): Promise<ColumnState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    // Get column with project info
    const column = await prisma.column.findUnique({
      where: { id: columnId },
      include: {
        project: {
          select: {
            id: true,
            ownerId: true,
            members: {
              where: { id: session.user.id },
              select: { id: true },
            },
          },
        },
        _count: {
          select: { tasks: true },
        },
      },
    });

    if (!column) {
      return { error: "Column not found" };
    }

    // Check if user has access to this project
    const hasAccess =
      column.project.ownerId === session.user.id ||
      column.project.members.length > 0;

    if (!hasAccess) {
      return { error: "Access denied" };
    }

    // Prevent deletion if column has tasks
    if (column._count.tasks > 0) {
      return { error: "Cannot delete column with tasks. Move tasks first." };
    }

    await deleteColumnChecked(prisma, columnId, { keepOneDone: false });

    revalidatePath(`/projects/${column.project.id}`);
    revalidatePath(`/projects/${column.project.id}/${column.subprojectId}`);
    return { success: true };
  } catch (e) {
    return structureError(e, "Failed to delete column");
  }
}

export async function updateColumn(
  columnId: string,
  formData: FormData
): Promise<ColumnState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  const name = formData.get("name") as string;
  const color = formData.get("color") as string;

  if (!name || name.trim().length === 0) {
    return { error: "Column name is required" };
  }

  try {
    // Get column with project info
    const column = await prisma.column.findUnique({
      where: { id: columnId },
      include: {
        project: {
          select: {
            id: true,
            ownerId: true,
            members: {
              where: { id: session.user.id },
              select: { id: true },
            },
          },
        },
      },
    });

    if (!column) {
      return { error: "Column not found" };
    }

    // Check if user has access to this project
    const hasAccess =
      column.project.ownerId === session.user.id ||
      column.project.members.length > 0;

    if (!hasAccess) {
      return { error: "Access denied" };
    }

    await updateColumnIn(prisma, columnId, { name, color: color || column.color });

    revalidatePath(`/projects/${column.project.id}`);
    revalidatePath(`/projects/${column.project.id}/${column.subprojectId}`);
    return { success: true };
  } catch (e) {
    return structureError(e, "Failed to update column");
  }
}

/** Marks (or unmarks) a column as the "done" column. The database then sets or
 *  clears completedAt on the column's tasks (trg_column_is_done). */
export async function setColumnDone(
  columnId: string,
  isDone: boolean
): Promise<ColumnState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const column = await prisma.column.findUnique({
      where: { id: columnId },
      select: {
        subprojectId: true,
        project: {
          select: {
            id: true,
            ownerId: true,
            members: {
              where: { id: session.user.id },
              select: { id: true },
            },
          },
        },
      },
    });

    if (!column) {
      return { error: "Column not found" };
    }

    const hasAccess =
      column.project.ownerId === session.user.id ||
      column.project.members.length > 0;

    if (!hasAccess) {
      return { error: "Access denied" };
    }

    await setColumnDoneIn(prisma, columnId, isDone, { keepOneDone: false });

    revalidatePath(`/projects/${column.project.id}`);
    revalidatePath(`/projects/${column.project.id}/${column.subprojectId}`);
    return { success: true };
  } catch (e) {
    return structureError(e, "Failed to update column");
  }
}

export async function reorderColumns(
  projectId: string,
  subprojectId: string,
  columnId: string,
  newPosition: number
): Promise<ColumnState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    // Check if user has access to this project
    const project = await prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [
          { ownerId: session.user.id },
          { members: { some: { id: session.user.id } } },
        ],
      },
    });

    if (!project) {
      return { error: "Project not found or access denied" };
    }

    if (!(await subprojectInProject(subprojectId, projectId))) {
      return { error: "Project not found or access denied" };
    }

    // Get all columns for this subproject
    const columns = await prisma.column.findMany({
      where: { subprojectId },
      orderBy: { position: "asc" },
    });

    const columnIndex = columns.findIndex((col) => col.id === columnId);
    if (columnIndex === -1) {
      return { error: "Column not found" };
    }

    // Reorder columns array
    const reordered = [...columns];
    const [movedColumn] = reordered.splice(columnIndex, 1);
    reordered.splice(newPosition, 0, movedColumn);

    await reorderColumnsIn(prisma, subprojectId, reordered.map((col) => col.id));

    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/${subprojectId}`);
    return { success: true };
  } catch (e) {
    return structureError(e, "Failed to reorder columns");
  }
}
