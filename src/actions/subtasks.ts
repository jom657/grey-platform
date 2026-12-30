"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { logActivity, ActivityTypes } from "@/lib/activity";
import { queueEmail } from "@/lib/notifications/email-queue";
import { rejectIfClient } from "@/lib/role-guards";

export interface SubtaskState {
  error?: string;
  success?: boolean;
  subtask?: {
    id: string;
    title: string;
    description: string | null;
    completed: boolean;
    position: number;
    taskId: string;
    assigneeId: string | null;
    assignee: null;
    links: { id: string; url: string; title: string | null; position: number }[];
  };
  link?: { id: string; url: string; title: string | null; position: number };
}

async function getProjectIdForSubtask(subtaskId: string) {
  const subtask = await prisma.subtask.findUnique({
    where: { id: subtaskId },
    include: { task: { select: { projectId: true } } },
  });
  return subtask ? { subtask, projectId: subtask.task.projectId } : null;
}

export async function createSubtask(
  taskId: string,
  title: string
): Promise<SubtaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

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
      select: { projectId: true, subprojectId: true, title: true },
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

    logActivity({
      projectId: task.projectId,
      subprojectId: task.subprojectId,
      taskId,
      userId: session.user.id,
      type: ActivityTypes.SUBTASK_ADDED,
      metadata: { taskTitle: task.title, subtaskTitle: created.title },
    });

    revalidatePath(`/projects/${task.projectId}`);
    return {
      success: true,
      subtask: {
        id: created.id,
        title: created.title,
        description: created.description,
        completed: created.completed,
        position: created.position,
        taskId: created.taskId,
        assigneeId: created.assigneeId,
        assignee: null,
        links: [],
      },
    };
  } catch {
    return { error: "Failed to create subtask" };
  }
}

export async function toggleSubtask(subtaskId: string): Promise<SubtaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const subtask = await prisma.subtask.findUnique({
      where: { id: subtaskId },
      include: {
        task: {
          select: { projectId: true, subprojectId: true, title: true },
        },
      },
    });

    if (!subtask) {
      return { error: "Subtask not found" };
    }

    const newCompleted = !subtask.completed;

    await prisma.subtask.update({
      where: { id: subtaskId },
      data: { completed: newCompleted },
    });

    logActivity({
      projectId: subtask.task.projectId,
      subprojectId: subtask.task.subprojectId,
      taskId: subtask.taskId,
      userId: session.user.id,
      type: newCompleted ? ActivityTypes.SUBTASK_COMPLETED : ActivityTypes.SUBTASK_UNCOMPLETED,
      metadata: { taskTitle: subtask.task.title, subtaskTitle: subtask.title },
    });

    revalidatePath(`/projects/${subtask.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to update subtask" };
  }
}

export async function deleteSubtask(subtaskId: string): Promise<SubtaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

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
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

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
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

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

export async function updateSubtask(
  subtaskId: string,
  data: { description?: string | null }
): Promise<SubtaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const found = await getProjectIdForSubtask(subtaskId);
    if (!found) return { error: "Subtask not found" };

    await prisma.subtask.update({
      where: { id: subtaskId },
      data: {
        ...(data.description !== undefined && { description: data.description }),
      },
    });

    revalidatePath(`/projects/${found.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to update subtask" };
  }
}

export async function updateSubtaskAssignee(
  subtaskId: string,
  assigneeId: string | null
): Promise<SubtaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const subtask = await prisma.subtask.findUnique({
      where: { id: subtaskId },
      include: {
        task: {
          select: { id: true, projectId: true },
        },
      },
    });

    if (!subtask) {
      return { error: "Subtask not found" };
    }

    const updated = await prisma.subtask.update({
      where: { id: subtaskId },
      data: { assigneeId },
      select: { title: true },
    });

    // Send instant email to newly assigned user
    if (assigneeId && assigneeId !== subtask.assigneeId) {
      await queueEmail(assigneeId, "TASK_ASSIGNED", {
        taskId: subtask.task.id,
        metadata: { subtaskTitle: updated.title, isSubtask: true },
      });
    }

    revalidatePath(`/projects/${subtask.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to update subtask assignee" };
  }
}

// ---- Subtask Link actions ----

export async function addSubtaskLink(
  subtaskId: string,
  url: string,
  title: string | null
): Promise<SubtaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  if (!url.trim()) return { error: "URL is required" };

  try {
    const found = await getProjectIdForSubtask(subtaskId);
    if (!found) return { error: "Subtask not found" };

    const maxPos = await prisma.subtaskLink.aggregate({
      where: { subtaskId },
      _max: { position: true },
    });

    const link = await prisma.subtaskLink.create({
      data: {
        subtaskId,
        url: url.trim(),
        title: title?.trim() || null,
        position: (maxPos._max.position ?? -1) + 1,
      },
    });

    revalidatePath(`/projects/${found.projectId}`);
    return { success: true, link: { id: link.id, url: link.url, title: link.title, position: link.position } };
  } catch {
    return { error: "Failed to add link" };
  }
}

export async function updateSubtaskLink(
  linkId: string,
  url: string,
  title: string | null
): Promise<SubtaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  if (!url.trim()) return { error: "URL is required" };

  try {
    const existing = await prisma.subtaskLink.findUnique({
      where: { id: linkId },
      include: { subtask: { include: { task: { select: { projectId: true } } } } },
    });
    if (!existing) return { error: "Link not found" };

    await prisma.subtaskLink.update({
      where: { id: linkId },
      data: { url: url.trim(), title: title?.trim() || null },
    });

    revalidatePath(`/projects/${existing.subtask.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to update link" };
  }
}

export async function removeSubtaskLink(linkId: string): Promise<SubtaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  try {
    const existing = await prisma.subtaskLink.findUnique({
      where: { id: linkId },
      include: { subtask: { include: { task: { select: { projectId: true } } } } },
    });
    if (!existing) return { error: "Link not found" };

    await prisma.subtaskLink.delete({ where: { id: linkId } });

    revalidatePath(`/projects/${existing.subtask.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to remove link" };
  }
}
