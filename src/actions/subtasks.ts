"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export interface SubtaskState {
  error?: string;
  success?: boolean;
  subtask?: {
    id: string;
    title: string;
    completed: boolean;
    position: number;
    taskId: string;
    assigneeId: string | null;
    assignee: null;
  };
}

export async function createSubtask(
  taskId: string,
  title: string
): Promise<SubtaskState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  if (!title || title.trim().length === 0) {
    return { error: "Subtask title is required" };
  }

  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { projectId: true },
    });

    if (!task) {
      return { error: "Task not found" };
    }

    const maxPosition = await prisma.subtask.findFirst({
      where: { taskId },
      orderBy: { position: "desc" },
      select: { position: true },
    });

    const created = await prisma.subtask.create({
      data: {
        title: title.trim(),
        taskId,
        position: (maxPosition?.position ?? -1) + 1,
      },
    });

    revalidatePath(`/projects/${task.projectId}`);
    return {
      success: true,
      subtask: {
        id: created.id,
        title: created.title,
        completed: created.completed,
        position: created.position,
        taskId: created.taskId,
        assigneeId: created.assigneeId,
        assignee: null,
      },
    };
  } catch {
    return { error: "Failed to create subtask" };
  }
}

export async function toggleSubtask(subtaskId: string): Promise<SubtaskState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const subtask = await prisma.subtask.findUnique({
      where: { id: subtaskId },
      include: {
        task: {
          select: { projectId: true },
        },
      },
    });

    if (!subtask) {
      return { error: "Subtask not found" };
    }

    await prisma.subtask.update({
      where: { id: subtaskId },
      data: { completed: !subtask.completed },
    });

    revalidatePath(`/projects/${subtask.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to update subtask" };
  }
}

export async function deleteSubtask(subtaskId: string): Promise<SubtaskState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const subtask = await prisma.subtask.findUnique({
      where: { id: subtaskId },
      include: {
        task: {
          select: { projectId: true },
        },
      },
    });

    if (!subtask) {
      return { error: "Subtask not found" };
    }

    await prisma.subtask.delete({
      where: { id: subtaskId },
    });

    revalidatePath(`/projects/${subtask.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to delete subtask" };
  }
}

export async function updateSubtaskTitle(
  subtaskId: string,
  title: string
): Promise<SubtaskState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  if (!title || title.trim().length === 0) {
    return { error: "Subtask title is required" };
  }

  try {
    const subtask = await prisma.subtask.findUnique({
      where: { id: subtaskId },
      include: {
        task: {
          select: { projectId: true },
        },
      },
    });

    if (!subtask) {
      return { error: "Subtask not found" };
    }

    await prisma.subtask.update({
      where: { id: subtaskId },
      data: { title: title.trim() },
    });

    revalidatePath(`/projects/${subtask.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to update subtask" };
  }
}

export async function reorderSubtasks(
  taskId: string,
  subtaskIds: string[]
): Promise<SubtaskState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { projectId: true },
    });

    if (!task) {
      return { error: "Task not found" };
    }

    // Update positions in a transaction
    await prisma.$transaction(
      subtaskIds.map((id, index) =>
        prisma.subtask.update({
          where: { id },
          data: { position: index },
        })
      )
    );

    revalidatePath(`/projects/${task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to reorder subtasks" };
  }
}

export async function updateSubtaskAssignee(
  subtaskId: string,
  assigneeId: string | null
): Promise<SubtaskState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const subtask = await prisma.subtask.findUnique({
      where: { id: subtaskId },
      include: {
        task: {
          select: { projectId: true },
        },
      },
    });

    if (!subtask) {
      return { error: "Subtask not found" };
    }

    await prisma.subtask.update({
      where: { id: subtaskId },
      data: { assigneeId },
    });

    revalidatePath(`/projects/${subtask.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to update subtask assignee" };
  }
}
