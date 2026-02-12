"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { Priority } from "@prisma/client";
import { syncTaskReminders } from "./reminders";
import { queueEmail, queueEmailWithRoleCheck } from "./email";
import { getManagersForProject } from "@/lib/notification-permissions";

export interface TaskState {
  error?: string;
  success?: boolean;
  task?: {
    id: string;
    title: string;
  };
}

// Check if current user can delete tasks (ADMIN or MANAGER only)
export async function canDeleteTasks(): Promise<boolean> {
  const session = await auth();
  if (!session?.user) {
    return false;
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  return user?.role === "ADMIN" || user?.role === "MANAGER";
}

export async function createTask(
  projectId: string,
  columnId: string,
  formData: FormData
): Promise<TaskState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  const title = formData.get("title") as string;

  if (!title || title.trim().length === 0) {
    return { error: "Task title is required" };
  }

  try {
    const maxPosition = await prisma.task.findFirst({
      where: { columnId },
      orderBy: { position: "desc" },
      select: { position: true },
    });

    const task = await prisma.task.create({
      data: {
        title: title.trim(),
        position: (maxPosition?.position ?? -1) + 1,
        columnId,
        projectId,
        creatorId: session.user.id,
      },
    });

    // Notify managers and admins about the new task
    const currentUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    });
    const creatorName = currentUser?.name || currentUser?.email || "Someone";

    const managers = await getManagersForProject(projectId);
    for (const manager of managers) {
      // Don't notify the creator
      if (manager.id !== session.user.id) {
        await queueEmailWithRoleCheck(
          manager.id,
          "TASK_CREATED",
          "TASK_CREATED",
          {
            taskId: task.id,
            metadata: { creatorName },
          }
        );
      }
    }

    revalidatePath(`/projects/${projectId}`);
    return { success: true, task: { id: task.id, title: task.title } };
  } catch {
    return { error: "Failed to create task" };
  }
}

export async function updateTask(
  taskId: string,
  data: {
    title?: string;
    description?: string | null;
    priority?: Priority;
    dueDate?: Date | null;
    assigneeId?: string | null;
  }
): Promise<TaskState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    // Get existing task to check for changes
    const existingTask = await prisma.task.findUnique({
      where: { id: taskId },
      select: {
        assigneeId: true,
        title: true,
        priority: true,
        dueDate: true,
        description: true,
        projectId: true,
      },
    });

    if (!existingTask) {
      return { error: "Task not found" };
    }

    const task = await prisma.task.update({
      where: { id: taskId },
      data,
      select: { id: true, title: true, projectId: true, dueDate: true },
    });

    // Sync reminders if due date was updated
    if (data.dueDate !== undefined) {
      await syncTaskReminders(taskId, task.dueDate);
    }

    // Build list of changes for notification
    const changes: string[] = [];
    if (data.title !== undefined && data.title !== existingTask.title) {
      changes.push(`Title changed to "${data.title}"`);
    }
    if (data.priority !== undefined && data.priority !== existingTask.priority) {
      changes.push(`Priority changed to ${data.priority}`);
    }
    if (data.dueDate !== undefined) {
      const newDate = data.dueDate ? data.dueDate.toISOString() : null;
      const oldDate = existingTask.dueDate ? existingTask.dueDate.toISOString() : null;
      if (newDate !== oldDate) {
        changes.push(data.dueDate ? `Due date set to ${data.dueDate.toLocaleDateString()}` : "Due date removed");
      }
    }
    if (data.assigneeId !== undefined && data.assigneeId !== existingTask.assigneeId) {
      changes.push("Assignee changed");
    }

    // Get updater info for emails
    const updater = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    });
    const updaterName = updater?.name || updater?.email || "Someone";

    // Queue email if assignee changed (and there's a new assignee who isn't the current user)
    if (
      data.assigneeId !== undefined &&
      data.assigneeId !== null &&
      data.assigneeId !== existingTask.assigneeId &&
      data.assigneeId !== session.user.id
    ) {
      await queueEmail(data.assigneeId, "TASK_ASSIGNED", {
        taskId,
        metadata: { assignerName: updaterName },
      });
    }

    // Notify managers about task updates (if there were changes)
    if (changes.length > 0) {
      const managers = await getManagersForProject(task.projectId);
      for (const manager of managers) {
        // Don't notify the updater
        if (manager.id !== session.user.id) {
          await queueEmailWithRoleCheck(
            manager.id,
            "TASK_UPDATED",
            "TASK_UPDATED",
            {
              taskId,
              metadata: { updaterName, changes },
            }
          );
        }
      }

      // Also notify the assignee about updates (if they're not the updater)
      if (existingTask.assigneeId && existingTask.assigneeId !== session.user.id) {
        await queueEmailWithRoleCheck(
          existingTask.assigneeId,
          "TASK_UPDATED",
          "TASK_UPDATED",
          {
            taskId,
            metadata: { updaterName, changes },
          },
          { isAssignee: true }
        );
      }
    }

    revalidatePath(`/projects/${task.projectId}`);
    return { success: true, task: { id: task.id, title: task.title } };
  } catch {
    return { error: "Failed to update task" };
  }
}

export async function deleteTask(taskId: string): Promise<TaskState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  // Check if user has permission to delete tasks (ADMIN or MANAGER only)
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    return { error: "Only Admins and Managers can delete tasks" };
  }

  try {
    const task = await prisma.task.delete({
      where: { id: taskId },
      select: { projectId: true },
    });

    revalidatePath(`/projects/${task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to delete task" };
  }
}

export async function moveTask(
  taskId: string,
  newColumnId: string,
  newPosition: number
): Promise<TaskState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { columnId: true, position: true, projectId: true },
    });

    if (!task) {
      return { error: "Task not found" };
    }

    const oldColumnId = task.columnId;
    const oldPosition = task.position;

    await prisma.$transaction(async (tx) => {
      if (oldColumnId === newColumnId) {
        if (oldPosition < newPosition) {
          await tx.task.updateMany({
            where: {
              columnId: newColumnId,
              position: { gt: oldPosition, lte: newPosition },
            },
            data: { position: { decrement: 1 } },
          });
        } else if (oldPosition > newPosition) {
          await tx.task.updateMany({
            where: {
              columnId: newColumnId,
              position: { gte: newPosition, lt: oldPosition },
            },
            data: { position: { increment: 1 } },
          });
        }
      } else {
        await tx.task.updateMany({
          where: {
            columnId: oldColumnId,
            position: { gt: oldPosition },
          },
          data: { position: { decrement: 1 } },
        });

        await tx.task.updateMany({
          where: {
            columnId: newColumnId,
            position: { gte: newPosition },
          },
          data: { position: { increment: 1 } },
        });
      }

      await tx.task.update({
        where: { id: taskId },
        data: {
          columnId: newColumnId,
          position: newPosition,
        },
      });
    });

    revalidatePath(`/projects/${task.projectId}`);
    revalidatePath("/my-tasks");
    return { success: true };
  } catch {
    return { error: "Failed to move task" };
  }
}

/**
 * Get all tasks assigned to the current user, grouped by column name.
 * Used for the "My Tasks" Kanban view.
 */
export async function getMyTasks() {
  const session = await auth();
  if (!session?.user) return [];

  const tasks = await prisma.task.findMany({
    where: { assigneeId: session.user.id },
    include: {
      column: { select: { id: true, name: true, color: true, position: true } },
      project: { select: { id: true, name: true } },
      assignee: { select: { id: true, name: true, email: true, image: true } },
      creator: { select: { id: true, name: true, email: true, image: true } },
      subtasks: { orderBy: { position: "asc" } },
      comments: {
        include: {
          author: { select: { id: true, name: true, email: true, image: true } },
        },
        orderBy: { createdAt: "desc" },
      },
    },
    orderBy: { position: "asc" },
  });

  // Group by column name, preserving column metadata for ordering
  const columnMap = new Map<
    string,
    { name: string; color: string; position: number; tasks: typeof tasks }
  >();

  for (const task of tasks) {
    const key = task.column.name;
    if (!columnMap.has(key)) {
      columnMap.set(key, {
        name: key,
        color: task.column.color,
        position: task.column.position,
        tasks: [],
      });
    }
    columnMap.get(key)!.tasks.push(task);
  }

  return Array.from(columnMap.values())
    .sort((a, b) => a.position - b.position)
    .map((col) => ({
      id: col.name, // virtual column ID = column name
      name: col.name,
      color: col.color,
      tasks: col.tasks,
    }));
}

/**
 * Move a task to a column identified by name within the same project.
 * Used in the "My Tasks" Kanban view where columns are virtual (grouped by name).
 */
export async function moveMyTaskToColumn(
  taskId: string,
  targetColumnName: string,
  newPosition: number
): Promise<TaskState> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { projectId: true },
    });

    if (!task) return { error: "Task not found" };

    // Find the matching column in the task's own project
    const targetColumn = await prisma.column.findFirst({
      where: { projectId: task.projectId, name: targetColumnName },
    });

    if (!targetColumn) {
      return {
        error: `Column "${targetColumnName}" does not exist in this task's project`,
      };
    }

    return moveTask(taskId, targetColumn.id, newPosition);
  } catch {
    return { error: "Failed to move task" };
  }
}

export async function getTask(taskId: string) {
  const session = await auth();
  if (!session?.user) {
    return null;
  }

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      assignee: {
        select: { id: true, name: true, email: true, image: true },
      },
      creator: {
        select: { id: true, name: true, email: true, image: true },
      },
      subtasks: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          title: true,
          completed: true,
          position: true,
          taskId: true,
          assigneeId: true,
          assignee: {
            select: { id: true, name: true, email: true, image: true },
          },
        },
      },
      comments: {
        include: {
          author: {
            select: { id: true, name: true, email: true, image: true },
          },
        },
        orderBy: { createdAt: "desc" },
      },
      project: {
        include: {
          members: {
            select: { id: true, name: true, email: true, image: true },
          },
          owner: {
            select: { id: true, name: true, email: true, image: true },
          },
        },
      },
    },
  });

  return task;
}
