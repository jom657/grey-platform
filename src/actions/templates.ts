"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { Priority } from "@prisma/client";

export interface TemplateState {
  error?: string;
  success?: boolean;
  templateId?: string;
}

// ---- Auth helper ----

async function requireManager() {
  const session = await auth();
  if (!session?.user) return null;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true },
  });

  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") return null;
  return { userId: user.id, role: user.role };
}

// ---- Template CRUD ----

export async function getTemplates() {
  const mgr = await requireManager();
  if (!mgr) return [];

  return prisma.projectTemplate.findMany({
    include: {
      createdBy: { select: { id: true, name: true, email: true } },
      _count: { select: { columns: true, tasks: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
}

export async function getTemplate(templateId: string) {
  const mgr = await requireManager();
  if (!mgr) return null;

  return prisma.projectTemplate.findUnique({
    where: { id: templateId },
    include: {
      createdBy: { select: { id: true, name: true, email: true } },
      columns: {
        orderBy: { position: "asc" },
        include: {
          tasks: {
            orderBy: { position: "asc" },
            include: {
              assignees: { select: { id: true, name: true, email: true, image: true } },
              departments: { select: { id: true, name: true } },
              subtasks: {
                orderBy: { position: "asc" },
                include: {
                  assignee: { select: { id: true, name: true, email: true, image: true } },
                  links: { orderBy: { position: "asc" }, select: { id: true, url: true, title: true, position: true } },
                },
              },
              defaultEmailTemplate: { select: { id: true, name: true } },
            },
          },
        },
      },
    },
  });
}

export async function getTemplatesForSelect() {
  const mgr = await requireManager();
  if (!mgr) return [];

  return prisma.projectTemplate.findMany({
    select: {
      id: true,
      name: true,
      description: true,
      _count: { select: { tasks: true } },
    },
    orderBy: { name: "asc" },
  });
}

const DEFAULT_TEMPLATE_COLUMNS = [
  { name: "To Do", position: 0, color: "#6366f1" },
  { name: "In Progress", position: 1, color: "#f59e0b" },
  { name: "Done", position: 2, color: "#22c55e", isDone: true },
];

export async function createTemplate(
  _prevState: TemplateState,
  formData: FormData
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  const name = formData.get("name") as string;
  const description = formData.get("description") as string;

  if (!name || name.trim().length === 0) {
    return { error: "Template name is required" };
  }

  try {
    const template = await prisma.projectTemplate.create({
      data: {
        name: name.trim(),
        description: description?.trim() || null,
        createdById: mgr.userId,
        columns: {
          create: DEFAULT_TEMPLATE_COLUMNS,
        },
      },
    });

    revalidatePath("/templates");
    return { success: true, templateId: template.id };
  } catch {
    return { error: "Failed to create template" };
  }
}

export async function updateTemplate(
  templateId: string,
  data: { name?: string; description?: string }
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  if (data.name !== undefined && data.name.trim().length === 0) {
    return { error: "Template name is required" };
  }

  try {
    await prisma.projectTemplate.update({
      where: { id: templateId },
      data: {
        ...(data.name !== undefined && { name: data.name.trim() }),
        ...(data.description !== undefined && { description: data.description.trim() || null }),
      },
    });

    revalidatePath("/templates");
    revalidatePath(`/templates/${templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to update template" };
  }
}

export async function deleteTemplate(templateId: string): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    await prisma.projectTemplate.delete({ where: { id: templateId } });
    revalidatePath("/templates");
    return { success: true };
  } catch {
    return { error: "Failed to delete template" };
  }
}

// ---- Column CRUD ----

export async function addTemplateColumn(
  templateId: string,
  name: string,
  color: string
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const maxPos = await prisma.templateColumn.aggregate({
      where: { templateId },
      _max: { position: true },
    });

    await prisma.templateColumn.create({
      data: {
        name,
        color,
        position: (maxPos._max.position ?? -1) + 1,
        templateId,
      },
    });

    revalidatePath(`/templates/${templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to add column" };
  }
}

export async function updateTemplateColumn(
  columnId: string,
  data: { name?: string; color?: string }
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const col = await prisma.templateColumn.update({
      where: { id: columnId },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.color !== undefined && { color: data.color }),
      },
    });

    revalidatePath(`/templates/${col.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to update column" };
  }
}

export async function deleteTemplateColumn(columnId: string): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const col = await prisma.templateColumn.delete({ where: { id: columnId } });
    revalidatePath(`/templates/${col.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to delete column" };
  }
}

// ---- Task CRUD ----

export async function addTemplateTask(
  templateId: string,
  columnId: string,
  title: string
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const maxPos = await prisma.templateTask.aggregate({
      where: { columnId },
      _max: { position: true },
    });

    await prisma.templateTask.create({
      data: {
        title,
        position: (maxPos._max.position ?? -1) + 1,
        columnId,
        templateId,
      },
    });

    revalidatePath(`/templates/${templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to add task" };
  }
}

export async function updateTemplateTask(
  taskId: string,
  data: {
    title?: string;
    description?: string | null;
    priority?: Priority;
    dueDays?: number | null;
    assigneeIds?: string[];
    departmentIds?: string[];
    defaultEmailTemplateId?: string | null;
  }
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const task = await prisma.templateTask.update({
      where: { id: taskId },
      data: {
        ...(data.title !== undefined && { title: data.title }),
        ...(data.description !== undefined && { description: data.description }),
        ...(data.priority !== undefined && { priority: data.priority }),
        ...(data.dueDays !== undefined && { dueDays: data.dueDays }),
        ...(data.assigneeIds !== undefined && {
          assignees: { set: data.assigneeIds.map((id) => ({ id })) },
        }),
        ...(data.departmentIds !== undefined && {
          departments: { set: data.departmentIds.map((id) => ({ id })) },
        }),
        ...(data.defaultEmailTemplateId !== undefined && {
          defaultEmailTemplateId: data.defaultEmailTemplateId,
        }),
      },
    });

    revalidatePath(`/templates/${task.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to update task" };
  }
}

export async function deleteTemplateTask(taskId: string): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const task = await prisma.templateTask.delete({ where: { id: taskId } });
    revalidatePath(`/templates/${task.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to delete task" };
  }
}

export async function reorderTemplateTask(
  taskId: string,
  columnId: string,
  newPosition: number
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const task = await prisma.templateTask.findUnique({
      where: { id: taskId },
      select: { position: true, templateId: true },
    });
    if (!task) return { error: "Task not found" };

    const oldPosition = task.position;

    await prisma.$transaction(async (tx) => {
      if (oldPosition < newPosition) {
        await tx.templateTask.updateMany({
          where: { columnId, position: { gt: oldPosition, lte: newPosition } },
          data: { position: { decrement: 1 } },
        });
      } else if (oldPosition > newPosition) {
        await tx.templateTask.updateMany({
          where: { columnId, position: { gte: newPosition, lt: oldPosition } },
          data: { position: { increment: 1 } },
        });
      }
      await tx.templateTask.update({
        where: { id: taskId },
        data: { position: newPosition },
      });
    });

    revalidatePath(`/templates/${task.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to reorder task" };
  }
}

// ---- Subtask CRUD ----

export async function addTemplateSubtask(
  taskId: string,
  title: string
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const maxPos = await prisma.templateSubtask.aggregate({
      where: { taskId },
      _max: { position: true },
    });

    const task = await prisma.templateTask.findUnique({
      where: { id: taskId },
      select: { templateId: true },
    });

    await prisma.templateSubtask.create({
      data: {
        title,
        position: (maxPos._max.position ?? -1) + 1,
        taskId,
      },
    });

    if (task) revalidatePath(`/templates/${task.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to add subtask" };
  }
}

export async function updateTemplateSubtask(
  subtaskId: string,
  data: {
    title?: string;
    assigneeId?: string | null;
    description?: string | null;
  }
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const subtask = await prisma.templateSubtask.update({
      where: { id: subtaskId },
      data: {
        ...(data.title !== undefined && { title: data.title }),
        ...(data.assigneeId !== undefined && { assigneeId: data.assigneeId }),
        ...(data.description !== undefined && { description: data.description }),
      },
      include: { task: { select: { templateId: true } } },
    });

    revalidatePath(`/templates/${subtask.task.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to update subtask" };
  }
}

export async function addTemplateSubtaskLink(
  subtaskId: string,
  url: string,
  title: string | null
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  if (!url.trim()) return { error: "URL is required" };

  try {
    const subtask = await prisma.templateSubtask.findUnique({
      where: { id: subtaskId },
      include: { task: { select: { templateId: true } } },
    });
    if (!subtask) return { error: "Subtask not found" };

    const maxPos = await prisma.templateSubtaskLink.aggregate({
      where: { subtaskId },
      _max: { position: true },
    });

    await prisma.templateSubtaskLink.create({
      data: {
        subtaskId,
        url: url.trim(),
        title: title?.trim() || null,
        position: (maxPos._max.position ?? -1) + 1,
      },
    });

    revalidatePath(`/templates/${subtask.task.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to add link" };
  }
}

export async function updateTemplateSubtaskLink(
  linkId: string,
  url: string,
  title: string | null
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  if (!url.trim()) return { error: "URL is required" };

  try {
    const link = await prisma.templateSubtaskLink.findUnique({
      where: { id: linkId },
      include: { subtask: { include: { task: { select: { templateId: true } } } } },
    });
    if (!link) return { error: "Link not found" };

    await prisma.templateSubtaskLink.update({
      where: { id: linkId },
      data: { url: url.trim(), title: title?.trim() || null },
    });

    revalidatePath(`/templates/${link.subtask.task.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to update link" };
  }
}

export async function removeTemplateSubtaskLink(linkId: string): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const link = await prisma.templateSubtaskLink.findUnique({
      where: { id: linkId },
      include: { subtask: { include: { task: { select: { templateId: true } } } } },
    });
    if (!link) return { error: "Link not found" };

    await prisma.templateSubtaskLink.delete({ where: { id: linkId } });

    revalidatePath(`/templates/${link.subtask.task.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to remove link" };
  }
}

export async function deleteTemplateSubtask(subtaskId: string): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const subtask = await prisma.templateSubtask.delete({
      where: { id: subtaskId },
      include: { task: { select: { templateId: true } } },
    });

    revalidatePath(`/templates/${subtask.task.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to delete subtask" };
  }
}

export async function reorderTemplateSubtask(
  subtaskId: string,
  taskId: string,
  newPosition: number
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    const subtask = await prisma.templateSubtask.findUnique({
      where: { id: subtaskId },
      select: { position: true, task: { select: { templateId: true } } },
    });
    if (!subtask) return { error: "Subtask not found" };

    const oldPosition = subtask.position;

    await prisma.$transaction(async (tx) => {
      if (oldPosition < newPosition) {
        await tx.templateSubtask.updateMany({
          where: { taskId, position: { gt: oldPosition, lte: newPosition } },
          data: { position: { decrement: 1 } },
        });
      } else if (oldPosition > newPosition) {
        await tx.templateSubtask.updateMany({
          where: { taskId, position: { gte: newPosition, lt: oldPosition } },
          data: { position: { increment: 1 } },
        });
      }
      await tx.templateSubtask.update({
        where: { id: subtaskId },
        data: { position: newPosition },
      });
    });

    revalidatePath(`/templates/${subtask.task.templateId}/edit`);
    return { success: true };
  } catch {
    return { error: "Failed to reorder subtask" };
  }
}

// ---- Apply Template ----

export async function applyTemplateToProject(
  templateId: string,
  projectId: string,
  subprojectId: string
): Promise<TemplateState> {
  const mgr = await requireManager();
  if (!mgr) return { error: "Unauthorized" };

  try {
    // Fetch template with full includes
    const template = await prisma.projectTemplate.findUnique({
      where: { id: templateId },
      include: {
        columns: { orderBy: { position: "asc" } },
        tasks: {
          orderBy: { position: "asc" },
          include: {
            assignees: { select: { id: true } },
            departments: {
              select: {
                id: true,
                users: { where: { isActive: true }, select: { id: true } },
              },
            },
            subtasks: {
              orderBy: { position: "asc" },
              include: { links: { orderBy: { position: "asc" } } },
            },
          },
        },
      },
    });

    if (!template) return { error: "Template not found" };

    // Fetch project members
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        members: { select: { id: true } },
      },
    });

    if (!project) return { error: "Project not found" };

    // Fetch subproject columns scoped to this subproject
    const subprojectColumns = await prisma.column.findMany({
      where: { subprojectId },
      orderBy: { position: "asc" },
    });

    const memberIdSet = new Set(project.members.map((m) => m.id));
    memberIdSet.add(project.ownerId);

    // Collect all assignee IDs from template tasks (direct + department members + subtask assignees)
    const allTemplateAssigneeIds = new Set<string>();
    for (const task of template.tasks) {
      for (const a of task.assignees) {
        allTemplateAssigneeIds.add(a.id);
      }
      for (const dept of task.departments) {
        for (const u of dept.users) {
          allTemplateAssigneeIds.add(u.id);
        }
      }
      for (const sub of task.subtasks) {
        if (sub.assigneeId) allTemplateAssigneeIds.add(sub.assigneeId);
      }
    }

    // Auto-add template assignees as project members if they aren't already
    const newMemberIds = Array.from(allTemplateAssigneeIds).filter(
      (id) => !memberIdSet.has(id)
    );
    if (newMemberIds.length > 0) {
      await prisma.project.update({
        where: { id: projectId },
        data: {
          members: {
            connect: newMemberIds.map((id) => ({ id })),
          },
        },
      });
      for (const id of newMemberIds) {
        memberIdSet.add(id);
      }
    }

    // Build column map: match by name or create new columns within subproject
    const columnMap = new Map<string, string>();
    let maxPosition = Math.max(-1, ...subprojectColumns.map((c) => c.position));

    for (const tCol of template.columns) {
      const existingCol = subprojectColumns.find(
        (c) => c.name.toLowerCase() === tCol.name.toLowerCase()
      );

      if (existingCol) {
        columnMap.set(tCol.id, existingCol.id);
      } else {
        maxPosition++;
        const newCol = await prisma.column.create({
          data: {
            name: tCol.name,
            position: maxPosition,
            color: tCol.color,
            isDone: tCol.isDone,
            projectId,
            subprojectId,
          },
        });
        columnMap.set(tCol.id, newCol.id);
      }
    }

    const now = new Date();

    // Clone tasks
    for (const task of template.tasks) {
      const targetColumnId = columnMap.get(task.columnId);
      if (!targetColumnId) continue;

      // Get max position in target column
      const maxTaskPos = await prisma.task.aggregate({
        where: { columnId: targetColumnId },
        _max: { position: true },
      });
      const taskPosition = (maxTaskPos._max.position ?? -1) + 1;

      // Resolve assignees: direct assignees + department members
      const assigneeIdSet = new Set<string>();
      for (const a of task.assignees) {
        assigneeIdSet.add(a.id);
      }
      for (const dept of task.departments) {
        for (const u of dept.users) {
          assigneeIdSet.add(u.id);
        }
      }

      // Calculate due date from dueDays
      let dueDate: Date | null = null;
      if (task.dueDays != null && task.dueDays > 0) {
        dueDate = new Date(now.getTime() + task.dueDays * 24 * 60 * 60 * 1000);
      }

      const departmentIds = task.departments.map((d) => d.id);

      await prisma.task.create({
        data: {
          title: task.title,
          description: task.description,
          position: taskPosition,
          priority: task.priority,
          dueDate,
          columnId: targetColumnId,
          projectId,
          subprojectId,
          creatorId: mgr.userId,
          defaultEmailTemplateId: task.defaultEmailTemplateId,
          ...(assigneeIdSet.size > 0 && {
            assignees: { connect: Array.from(assigneeIdSet).map((id) => ({ id })) },
          }),
          ...(departmentIds.length > 0 && {
            departments: { connect: departmentIds.map((id) => ({ id })) },
          }),
          subtasks: {
            create: task.subtasks.map((sub) => ({
              title: sub.title,
              position: sub.position,
              assigneeId: sub.assigneeId ?? null,
              description: sub.description ?? null,
              links: sub.links.length > 0 ? {
                create: sub.links.map((l) => ({
                  url: l.url,
                  title: l.title,
                  position: l.position,
                })),
              } : undefined,
            })),
          },
        },
      });
    }

    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/${subprojectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to apply template" };
  }
}
