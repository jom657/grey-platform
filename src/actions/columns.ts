"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export interface ColumnState {
  error?: string;
  success?: boolean;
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

    // Get the next position within this subproject
    const lastColumn = await prisma.column.findFirst({
      where: { subprojectId },
      orderBy: { position: "desc" },
      select: { position: true },
    });
    const nextPosition = lastColumn ? lastColumn.position + 1 : 0;

    await prisma.column.create({
      data: {
        name: name.trim(),
        color: color || "#6366f1",
        position: nextPosition,
        projectId,
        subprojectId,
      },
    });

    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/${subprojectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to create column" };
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

    await prisma.column.delete({
      where: { id: columnId },
    });

    revalidatePath(`/projects/${column.project.id}`);
    revalidatePath(`/projects/${column.project.id}/${column.subprojectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to delete column" };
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

    await prisma.column.update({
      where: { id: columnId },
      data: {
        name: name.trim(),
        color: color || column.color,
      },
    });

    revalidatePath(`/projects/${column.project.id}`);
    revalidatePath(`/projects/${column.project.id}/${column.subprojectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to update column" };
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

    await prisma.column.update({
      where: { id: columnId },
      data: { isDone },
    });

    revalidatePath(`/projects/${column.project.id}`);
    revalidatePath(`/projects/${column.project.id}/${column.subprojectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to update column" };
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

    // Update positions in database
    await Promise.all(
      reordered.map((col, index) =>
        prisma.column.update({
          where: { id: col.id },
          data: { position: index },
        })
      )
    );

    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/${subprojectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to reorder columns" };
  }
}
