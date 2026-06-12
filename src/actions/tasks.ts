"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { Priority } from "@prisma/client";
import { syncTaskReminders } from "./reminders";
import { queueEmail, queueEmailWithRoleCheck } from "./email";
import { getManagersForProject } from "@/lib/notification-permissions";
import { logActivity, ActivityTypes } from "@/lib/activity";
import { rejectIfClient } from "@/lib/role-guards";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { ensureEmailTasksSubproject } from "@/lib/email-tasks/ensure-subproject";
import { ensureMeetingNotesSubproject } from "@/lib/email-tasks/ensure-meeting-notes-subproject";

export interface TaskState {
  error?: string;
  success?: boolean;
  task?: {
    id: string;
    title: string;
  };
}

export interface TaskLinkState {
  error?: string;
  success?: boolean;
  link?: { id: string; url: string; title: string | null; position: number };
}

// Check if current user can delete tasks (ADMIN or MANAGER only)
export async function canDeleteTasks(taskId?: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user) {
    return false;
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (user?.role === "ADMIN" || user?.role === "MANAGER") {
    return true;
  }

  // Allow the task creator to delete their own task
  if (taskId) {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { creatorId: true },
    });
    return task?.creatorId === session.user.id;
  }

  return false;
}

export async function createTask(
  projectId: string,
  subprojectId: string,
  columnId: string,
  formData: FormData
): Promise<TaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  const title = formData.get("title") as string;

  if (!title || title.trim().length === 0) {
    return { error: "Task title is required" };
  }

  try {
    const [maxPosition, column] = await Promise.all([
      prisma.task.findFirst({
        where: { columnId },
        orderBy: { position: "desc" },
        select: { position: true },
      }),
      prisma.column.findUnique({ where: { id: columnId }, select: { name: true } }),
    ]);

    const task = await prisma.task.create({
      data: {
        title: title.trim(),
        position: (maxPosition?.position ?? -1) + 1,
        columnId,
        projectId,
        subprojectId,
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

    logActivity({
      projectId,
      subprojectId,
      taskId: task.id,
      userId: session.user.id,
      type: ActivityTypes.TASK_CREATED,
      metadata: { taskTitle: task.title, columnName: column?.name ?? "" },
    });

    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/${subprojectId}`);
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
    assigneeIds?: string[];
    departmentIds?: string[];
  }
): Promise<TaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    // Get existing task to check for changes
    const existingTask = await prisma.task.findUnique({
      where: { id: taskId },
      select: {
        assignees: { select: { id: true } },
        title: true,
        priority: true,
        dueDate: true,
        description: true,
        projectId: true,
        subprojectId: true,
      },
    });

    if (!existingTask) {
      return { error: "Task not found" };
    }

    // Build Prisma update data (separate relation fields from scalar fields)
    const { assigneeIds, departmentIds, ...scalarData } = data;
    const task = await prisma.task.update({
      where: { id: taskId },
      data: {
        ...scalarData,
        ...(assigneeIds !== undefined && {
          assignees: { set: assigneeIds.map((id) => ({ id })) },
        }),
        ...(departmentIds !== undefined && {
          departments: { set: departmentIds.map((id) => ({ id })) },
        }),
      },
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

    // Get updater info for emails
    const updater = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    });
    const updaterName = updater?.name || updater?.email || "Someone";

    // Handle assignee changes
    if (assigneeIds !== undefined) {
      const existingAssigneeIds = existingTask.assignees.map((a) => a.id);
      const addedIds = assigneeIds.filter((id) => !existingAssigneeIds.includes(id));
      const removedIds = existingAssigneeIds.filter((id) => !assigneeIds.includes(id));

      if (addedIds.length > 0 || removedIds.length > 0) {
        changes.push("Assignees changed");
      }

      // Email newly added assignees (skip the updater)
      for (const newAssigneeId of addedIds) {
        if (newAssigneeId !== session.user.id) {
          await queueEmail(newAssigneeId, "TASK_ASSIGNED", {
            taskId,
            metadata: { assignerName: updaterName },
          });
        }
      }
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

      // Notify all current assignees about updates (not the updater)
      const currentAssigneeIds = assigneeIds ?? existingTask.assignees.map((a) => a.id);
      for (const assigneeId of currentAssigneeIds) {
        if (assigneeId !== session.user.id) {
          await queueEmailWithRoleCheck(
            assigneeId,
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
    }

    // Log activity for each type of change
    const taskTitle = data.title ?? existingTask.title;
    if (data.title !== undefined && data.title !== existingTask.title) {
      logActivity({
        projectId: task.projectId,
        subprojectId: existingTask.subprojectId,
        taskId,
        userId: session.user.id,
        type: ActivityTypes.TASK_TITLE_UPDATED,
        metadata: { taskTitle: data.title, oldTitle: existingTask.title },
      });
    }
    if (data.priority !== undefined && data.priority !== existingTask.priority) {
      logActivity({
        projectId: task.projectId,
        subprojectId: existingTask.subprojectId,
        taskId,
        userId: session.user.id,
        type: ActivityTypes.TASK_PRIORITY_UPDATED,
        metadata: { taskTitle, from: existingTask.priority, to: data.priority },
      });
    }
    if (data.dueDate !== undefined) {
      const newDate = data.dueDate ? data.dueDate.toISOString() : null;
      const oldDate = existingTask.dueDate ? existingTask.dueDate.toISOString() : null;
      if (newDate !== oldDate) {
        logActivity({
          projectId: task.projectId,
          subprojectId: existingTask.subprojectId,
          taskId,
          userId: session.user.id,
          type: ActivityTypes.TASK_DUE_DATE_UPDATED,
          metadata: {
            taskTitle,
            from: oldDate ?? null,
            to: newDate ?? null,
          },
        });
      }
    }
    if (data.description !== undefined && data.description !== existingTask.description) {
      logActivity({
        projectId: task.projectId,
        subprojectId: existingTask.subprojectId,
        taskId,
        userId: session.user.id,
        type: ActivityTypes.TASK_DESCRIPTION_UPDATED,
        metadata: { taskTitle },
      });
    }
    if (assigneeIds !== undefined) {
      const existingAssigneeIds = existingTask.assignees.map((a) => a.id);
      const addedIds   = assigneeIds.filter((id) => !existingAssigneeIds.includes(id));
      const removedIds = existingAssigneeIds.filter((id) => !assigneeIds.includes(id));
      if (addedIds.length > 0 || removedIds.length > 0) {
        // Fetch names for display
        const [addedUsers, removedUsers] = await Promise.all([
          addedIds.length > 0
            ? prisma.user.findMany({ where: { id: { in: addedIds } }, select: { name: true, email: true } })
            : Promise.resolve([]),
          removedIds.length > 0
            ? prisma.user.findMany({ where: { id: { in: removedIds } }, select: { name: true, email: true } })
            : Promise.resolve([]),
        ]);
        logActivity({
          projectId: task.projectId,
          subprojectId: existingTask.subprojectId,
          taskId,
          userId: session.user.id,
          type: ActivityTypes.TASK_ASSIGNEE_UPDATED,
          metadata: {
            taskTitle,
            added:   addedUsers.map((u)   => u.name ?? u.email ?? "Unknown"),
            removed: removedUsers.map((u) => u.name ?? u.email ?? "Unknown"),
          },
        });
      }
    }

    revalidatePath(`/projects/${task.projectId}`);
    revalidatePath(`/projects/${task.projectId}/${existingTask.subprojectId}`);
    return { success: true, task: { id: task.id, title: task.title } };
  } catch {
    return { error: "Failed to update task" };
  }
}

export async function deleteTask(taskId: string): Promise<TaskState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  // Check if user has permission to delete tasks
  const [currentUser, task] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true },
    }),
    prisma.task.findUnique({
      where: { id: taskId },
      select: { creatorId: true, projectId: true, subprojectId: true, title: true },
    }),
  ]);

  if (!task) {
    return { error: "Task not found" };
  }

  const isAdminOrManager = currentUser?.role === "ADMIN" || currentUser?.role === "MANAGER";
  const isCreator = task.creatorId === session.user.id;

  if (!isAdminOrManager && !isCreator) {
    return { error: "Only Admins, Managers, or the task creator can delete tasks" };
  }

  try {
    logActivity({
      projectId: task.projectId,
      subprojectId: task.subprojectId,
      taskId,
      userId: session.user.id,
      type: ActivityTypes.TASK_DELETED,
      metadata: { taskTitle: task.title },
    });

    await prisma.task.delete({
      where: { id: taskId },
    });

    revalidatePath(`/projects/${task.projectId}`);
    revalidatePath(`/projects/${task.projectId}/${task.subprojectId}`);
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
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { columnId: true, position: true, projectId: true, subprojectId: true, title: true },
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

    // Log column change (not position-only reorders)
    if (oldColumnId !== newColumnId) {
      const [oldColumn, newColumn] = await Promise.all([
        prisma.column.findUnique({ where: { id: oldColumnId }, select: { name: true } }),
        prisma.column.findUnique({ where: { id: newColumnId }, select: { name: true } }),
      ]);
      logActivity({
        projectId: task.projectId,
        subprojectId: task.subprojectId,
        taskId,
        userId: session.user.id,
        type: ActivityTypes.TASK_MOVED,
        metadata: {
          taskTitle:  task.title,
          fromColumn: oldColumn?.name ?? "",
          toColumn:   newColumn?.name ?? "",
        },
      });
    }

    revalidatePath(`/projects/${task.projectId}`);
    revalidatePath(`/projects/${task.projectId}/${task.subprojectId}`);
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

  // Fetch the user's role for rule 4 (admin/manager see unassigned-subtask tasks)
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  const isAdminOrManager =
    currentUser?.role === "ADMIN" || currentUser?.role === "MANAGER";
  const userId = session.user.id;

  const tasks = await prisma.task.findMany({
    where: {
      OR: [
        { assignees: { some: { id: userId } } },
        { subtasks: { some: { assigneeId: userId } } },
      ],
      project: { status: { not: "COMPLETED" } },
    },
    include: {
      column: { select: { id: true, name: true, color: true, position: true } },
      project: { select: { id: true, name: true, status: true } },
      subproject: { select: { id: true, name: true } },
      assignees: { select: { id: true, name: true, email: true, image: true } },
      creator: { select: { id: true, name: true, email: true, image: true } },
      subtasks: {
        orderBy: { position: "asc" },
        include: {
          assignee: { select: { id: true, name: true, email: true, image: true } },
          links: { orderBy: { position: "asc" }, select: { id: true, url: true, title: true, position: true } },
        },
      },
      comments: {
        include: {
          author: { select: { id: true, name: true, email: true, image: true } },
        },
        orderBy: { createdAt: "desc" },
      },
    },
    orderBy: { position: "asc" },
  });

  // Apply My Tasks visibility rules per-task
  const visibleTasks = tasks.flatMap((task) => {
    const isDirectAssignee = task.assignees.some((a) => a.id === userId);
    const hasSubtasks = task.subtasks.length > 0;

    // Rule 3: directly assigned, no subtasks → always show
    if (!hasSubtasks) {
      return isDirectAssignee ? [task] : [];
    }

    // Task has subtasks — check which belong to the current user
    const mySubtasks = task.subtasks.filter((s) => s.assigneeId === userId);

    // Rule 1: user has subtasks assigned to them → show only those subtasks
    if (mySubtasks.length > 0) {
      return [{ ...task, subtasks: mySubtasks }];
    }

    // No subtasks assigned to current user — check if any are assigned to others
    const hasSubtasksAssignedToOthers = task.subtasks.some(
      (s) => s.assigneeId !== null && s.assigneeId !== userId
    );

    // Rule 2: subtasks exist but all belong to other users → never show
    if (hasSubtasksAssignedToOthers) {
      return [];
    }

    // All subtasks are unassigned (no assigneeId on any)
    const isMultiAssignee = task.assignees.length > 1;

    if (isMultiAssignee) {
      // Rule 4: multi-assignee task with unassigned subtasks → ADMIN/MANAGER only
      return isAdminOrManager ? [task] : [];
    }

    // Single-assignee task (the current user) with unassigned subtasks → show
    return isDirectAssignee ? [task] : [];
  });

  // Group by column name, preserving column metadata for ordering
  const columnMap = new Map<
    string,
    { name: string; color: string; position: number; tasks: typeof visibleTasks }
  >();

  for (const task of visibleTasks) {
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
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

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
      assignees: {
        select: { id: true, name: true, email: true, image: true },
      },
      departments: {
        select: { id: true, name: true },
      },
      creator: {
        select: { id: true, name: true, email: true, image: true },
      },
      subproject: {
        select: { id: true, name: true },
      },
      subtasks: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          title: true,
          description: true,
          completed: true,
          position: true,
          taskId: true,
          assigneeId: true,
          assignee: {
            select: { id: true, name: true, email: true, image: true },
          },
          links: {
            orderBy: { position: "asc" },
            select: { id: true, url: true, title: true, position: true },
          },
        },
      },
      links: {
        orderBy: { position: "asc" },
        select: { id: true, url: true, title: true, position: true },
      },
      comments: {
        include: {
          author: {
            select: { id: true, name: true, email: true, image: true },
          },
        },
        orderBy: { createdAt: "desc" },
      },
      column: {
        select: { id: true, name: true, color: true },
      },
      project: {
        include: {
          members: {
            select: { id: true, name: true, email: true, image: true },
          },
          owner: {
            select: { id: true, name: true, email: true, image: true },
          },
          clientUsers: {
            select: { id: true, name: true, email: true, image: true },
          },
          clientLinks: {
            include: {
              client: {
                select: { id: true, name: true, contactEmail: true, ccEmails: true },
              },
            },
          },
        },
      },
      attachments: {
        select: { id: true, originalName: true, mimeType: true, size: true },
      },
      defaultEmailTemplate: {
        select: { id: true, name: true },
      },
    },
  });

  return task;
}

/**
 * Users that can be @-mentioned or assigned on a task. Every active team
 * member (ADMIN/MANAGER/MEMBER) is taggable on any task regardless of project
 * membership. CLIENT users are only included for their own linked projects so
 * we never notify a client about a project they can't access.
 */
export async function getMentionableUsers(
  projectId?: string
): Promise<{ id: string; name: string | null; email: string; image: string | null }[]> {
  const session = await auth();
  if (!session?.user) return [];

  const team = await prisma.user.findMany({
    where: { isActive: true, role: { not: "CLIENT" } },
    select: { id: true, name: true, email: true, image: true },
    orderBy: [{ name: "asc" }, { email: "asc" }],
  });

  if (!projectId) return team;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      clientUsers: {
        where: { isActive: true },
        select: { id: true, name: true, email: true, image: true },
      },
    },
  });

  const seen = new Set(team.map((u) => u.id));
  const merged = [...team];
  for (const c of project?.clientUsers ?? []) {
    if (!seen.has(c.id)) {
      seen.add(c.id);
      merged.push(c);
    }
  }
  return merged;
}

// ---- Task Link actions ----

export async function addTaskLink(
  taskId: string,
  url: string,
  title: string | null
): Promise<TaskLinkState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { projectId: true },
    });
    if (!task) return { error: "Task not found" };

    const maxPos = await prisma.taskLink.aggregate({
      where: { taskId },
      _max: { position: true },
    });

    const link = await prisma.taskLink.create({
      data: {
        taskId,
        url: url.trim(),
        title: title?.trim() || null,
        position: (maxPos._max.position ?? -1) + 1,
      },
      select: { id: true, url: true, title: true, position: true },
    });

    revalidatePath(`/projects/${task.projectId}`);
    return { success: true, link };
  } catch {
    return { error: "Failed to add link" };
  }
}

export async function updateTaskLink(
  linkId: string,
  url: string,
  title: string | null
): Promise<TaskLinkState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  try {
    const existing = await prisma.taskLink.findUnique({
      where: { id: linkId },
      include: { task: { select: { projectId: true } } },
    });
    if (!existing) return { error: "Link not found" };

    const link = await prisma.taskLink.update({
      where: { id: linkId },
      data: { url: url.trim(), title: title?.trim() || null },
      select: { id: true, url: true, title: true, position: true },
    });

    revalidatePath(`/projects/${existing.task.projectId}`);
    return { success: true, link };
  } catch {
    return { error: "Failed to update link" };
  }
}

export async function removeTaskLink(linkId: string): Promise<TaskLinkState> {
  const guard = await rejectIfClient();
  if (!guard.ok) return { error: guard.error };

  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  try {
    const existing = await prisma.taskLink.findUnique({
      where: { id: linkId },
      include: { task: { select: { projectId: true } } },
    });
    if (!existing) return { error: "Link not found" };

    await prisma.taskLink.delete({ where: { id: linkId } });

    revalidatePath(`/projects/${existing.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to remove link" };
  }
}

// ---- Email template default ----

export async function setTaskDefaultEmailTemplate(
  taskId: string,
  templateId: string | null,
): Promise<void> {
  // Admin/Manager only — members can't pre-attach templates.
  const { userId } = await requireAdminOrManager();
  void userId;

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { column: { select: { project: { select: { id: true } } } } },
  });
  if (!task) throw new Error("Task not found");

  if (templateId) {
    const tpl = await prisma.emailTemplate.findUnique({ where: { id: templateId } });
    if (!tpl) throw new Error("Template not found");
  }

  await prisma.task.update({
    where: { id: taskId },
    data: { defaultEmailTemplateId: templateId },
  });
  revalidatePath(`/projects/${task.column.project.id}`);
}

// ---- Cross-project move (for tasks landed in Unsorted that need rerouting) ----

/**
 * Returns a flat list of active projects suitable for the reassignment
 * picker. Admin/Manager only — anyone using this picker is doing it
 * from inside the privileged "Move to project" action. Excludes
 * archived projects (COMPLETED / CANCELED) so the dropdown stays clean.
 */
export async function listProjectsForReassignment(): Promise<
  Array<{ id: string; name: string }>
> {
  try {
    await requireAdminOrManager();
  } catch {
    return [];
  }

  const projects = await prisma.project.findMany({
    where: { status: { notIn: ["COMPLETED", "CANCELED"] } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return projects;
}


export interface MoveTaskToProjectResult {
  error?: string;
  success?: boolean;
  newProjectId?: string;
  newSubprojectId?: string;
}

/**
 * Move a task from its current project to a different project.
 * Auto-creates the matching per-source subproject on the target (Email
 * Tasks or Meeting Notes, mirroring the source). Lands the task in the
 * target's "New" column.
 *
 * Admin/Manager only. Designed for re-routing tasks out of the Unsorted
 * project once a human identifies the real owner.
 */
export async function moveTaskToProject(
  taskId: string,
  targetProjectId: string,
): Promise<MoveTaskToProjectResult> {
  // Admin / Manager only — reassignment is a privileged operation.
  let userId: string;
  try {
    const auth = await requireAdminOrManager();
    userId = auth.userId;
  } catch {
    return { error: "Forbidden" };
  }

  if (!taskId || !targetProjectId) {
    return { error: "taskId and targetProjectId are required" };
  }

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      title: true,
      columnId: true,
      position: true,
      projectId: true,
      subprojectId: true,
      subproject: {
        select: {
          isMeetingNotes: true,
          isEmailTasks: true,
        },
      },
      project: { select: { name: true } },
    },
  });
  if (!task) return { error: "Task not found" };

  if (task.projectId === targetProjectId) {
    return { error: "Task is already in that project" };
  }

  const targetProject = await prisma.project.findUnique({
    where: { id: targetProjectId },
    select: { id: true, name: true },
  });
  if (!targetProject) return { error: "Target project not found" };

  // Pick the destination per-source subproject on the target, mirroring
  // the source. If the task was in Meeting Notes, land in target's
  // Meeting Notes. Email Tasks (or any other kind) → target's Email
  // Tasks. Auto-creates whichever is missing.
  const destination = task.subproject?.isMeetingNotes
    ? await ensureMeetingNotesSubproject(targetProject.id)
    : await ensureEmailTasksSubproject(targetProject.id);

  // Position = end of the target "New" column
  const last = await prisma.task.findFirst({
    where: { columnId: destination.newColumnId },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  const newPosition = (last?.position ?? -1) + 1;

  // Move the task: project + subproject + column all change at once.
  // Also close the gap in the old column so positions stay dense.
  try {
    await prisma.$transaction(async (tx) => {
      await tx.task.updateMany({
        where: {
          columnId: task.columnId,
          position: { gt: task.position },
        },
        data: { position: { decrement: 1 } },
      });

      await tx.task.update({
        where: { id: taskId },
        data: {
          projectId: targetProject.id,
          subprojectId: destination.subprojectId,
          columnId: destination.newColumnId,
          position: newPosition,
        },
      });
    });
  } catch {
    return { error: "Failed to move task" };
  }

  // Log on BOTH projects so each one's activity feed shows the move.
  logActivity({
    projectId: task.projectId,
    subprojectId: task.subprojectId,
    taskId,
    userId,
    type: ActivityTypes.TASK_MOVED,
    metadata: {
      taskTitle:    task.title,
      moveKind:     "cross-project",
      fromProject:  task.project?.name ?? "",
      toProject:    targetProject.name,
      direction:    "out",
    },
  });
  logActivity({
    projectId: targetProject.id,
    subprojectId: destination.subprojectId,
    taskId,
    userId,
    type: ActivityTypes.TASK_MOVED,
    metadata: {
      taskTitle:    task.title,
      moveKind:     "cross-project",
      fromProject:  task.project?.name ?? "",
      toProject:    targetProject.name,
      direction:    "in",
    },
  });

  revalidatePath(`/projects/${task.projectId}`);
  revalidatePath(`/projects/${task.projectId}/${task.subprojectId}`);
  revalidatePath(`/projects/${targetProject.id}`);
  revalidatePath(`/projects/${targetProject.id}/${destination.subprojectId}`);
  revalidatePath("/my-tasks");

  return {
    success: true,
    newProjectId: targetProject.id,
    newSubprojectId: destination.subprojectId,
  };
}
