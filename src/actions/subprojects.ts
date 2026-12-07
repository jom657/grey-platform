"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { logActivity, ActivityTypes } from "@/lib/activity";
import { startOfTodayUtc } from "@/lib/projects/subproject-summary";
import {
  StructureError,
  deleteSubprojectChecked,
  renameSubproject,
  reorderSubprojectsIn,
  setShowOnReport,
} from "@/lib/projects/structure";

export interface SubprojectState {
  error?: string;
  success?: boolean;
  subprojectId?: string;
}

const DEFAULT_COLUMNS = [
  { name: "To Do", position: 0, color: "#6366f1" },
  { name: "In Progress", position: 1, color: "#f59e0b" },
  { name: "Done", position: 2, color: "#22c55e", isDone: true },
];

// The structural writes (rename, delete, reorder, report switch) live in
// src/lib/projects/structure.ts, shared with the portal. The team may delete system groups
// (allowSystem). createSubproject stays here: templates, members and departments are team-only.
function structureError(e: unknown, fallback: string): SubprojectState {
  return { error: e instanceof StructureError ? e.message : fallback };
}

async function getProjectAccess(projectId: string, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (user?.role === "ADMIN") return { hasAccess: true, isManager: true };

  // Team roles (MANAGER/MEMBER) can reach any project. Manager privileges
  // apply to MANAGER role or the project owner.
  if (user?.role !== "CLIENT") {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    });
    const isManager = user?.role === "MANAGER" || project?.ownerId === userId;
    return { hasAccess: true, isManager };
  }

  // CLIENT users get access only via the dedicated clientUsers relation.
  const project = await prisma.project.findFirst({
    where: { id: projectId, clientUsers: { some: { id: userId } } },
    select: { id: true },
  });
  return { hasAccess: !!project, isManager: false };
}

export async function getSubprojectsForProject(projectId: string) {
  const session = await auth();
  if (!session?.user) return [];

  const { hasAccess } = await getProjectAccess(projectId, session.user.id);
  if (!hasAccess) return [];

  const [subs, overdue] = await Promise.all([
    prisma.subproject.findMany({
      where: { projectId },
      include: {
        department: { select: { id: true, name: true } },
        members: { select: { id: true, name: true, email: true, image: true } },
        _count: { select: { tasks: true, columns: true } },
        columns: {
          select: { id: true, name: true, position: true, isDone: true, color: true, _count: { select: { tasks: true } } },
          orderBy: { position: "asc" },
        },
      },
      orderBy: { position: "asc" },
    }),
    // Open tasks due before today, per column (the overview's "Overdue").
    prisma.task.groupBy({
      by: ["columnId"],
      where: { projectId, completedAt: null, dueDate: { lt: startOfTodayUtc() } },
      _count: { _all: true },
    }),
  ]);
  const overdueByColumn = new Map(overdue.map((o) => [o.columnId, o._count._all]));
  return subs.map((s) => ({
    ...s,
    overdue: s.columns.reduce((n, c) => n + (c.isDone ? 0 : (overdueByColumn.get(c.id) ?? 0)), 0),
  }));
}

export async function getSubproject(subprojectId: string) {
  const session = await auth();
  if (!session?.user) return null;

  const subproject = await prisma.subproject.findUnique({
    where: { id: subprojectId },
    include: {
      department: { select: { id: true, name: true } },
      members: { select: { id: true, name: true, email: true, image: true } },
      project: {
        select: {
          id: true,
          name: true,
          description: true,
          ownerId: true,
          googleDriveFolderId: true,
          owner: { select: { id: true, name: true, email: true, image: true } },
          members: { select: { id: true, name: true, email: true, image: true } },
          clientUsers: { select: { id: true, name: true, email: true, image: true } },
          departments: { select: { id: true, name: true } },
        },
      },
      columns: {
        orderBy: { position: "asc" },
        include: {
          tasks: {
            orderBy: { position: "asc" },
            include: {
              assignees: { select: { id: true, name: true, email: true, image: true } },
              departments: { select: { id: true, name: true } },
              creator: { select: { id: true, name: true, email: true, image: true } },
              subtasks: {
                orderBy: { position: "asc" },
                include: {
                  links: { orderBy: { position: "asc" } },
                },
              },
              comments: {
                include: {
                  author: { select: { id: true, name: true, email: true, image: true } },
                },
                orderBy: { createdAt: "desc" },
              },
              _count: { select: { attachments: true } },
            },
          },
        },
      },
    },
  });

  if (!subproject) return null;

  // Auth check
  const { hasAccess } = await getProjectAccess(subproject.projectId, session.user.id);
  if (!hasAccess) return null;

  return subproject;
}

export async function createSubproject(
  projectId: string,
  name: string,
  description?: string | null,
  departmentId?: string | null,
  memberIds?: string[],
  templateId?: string | null
): Promise<SubprojectState> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  if (!name || name.trim().length === 0) return { error: "Subproject name is required" };

  const { hasAccess, isManager } = await getProjectAccess(projectId, session.user.id);
  if (!hasAccess) return { error: "Project not found or access denied" };
  if (!isManager) return { error: "Only managers and admins can create subprojects" };

  try {
    const maxPos = await prisma.subproject.aggregate({
      where: { projectId },
      _max: { position: true },
    });

    const subproject = await prisma.subproject.create({
      data: {
        name: name.trim(),
        description: description?.trim() || null,
        position: (maxPos._max.position ?? -1) + 1,
        projectId,
        ...(departmentId ? { departmentId } : {}),
        ...(memberIds && memberIds.length > 0
          ? { members: { connect: memberIds.map((id) => ({ id })) } }
          : {}),
      },
    });

    if (templateId) {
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

      if (template) {
        // Auto-add template assignees as project members
        const project = await prisma.project.findUnique({
          where: { id: projectId },
          include: { members: { select: { id: true } } },
        });
        const memberIdSet = new Set(project?.members.map((m) => m.id) ?? []);
        if (project) memberIdSet.add(project.ownerId);

        const allTemplateAssigneeIds = new Set<string>();
        for (const task of template.tasks) {
          for (const a of task.assignees) allTemplateAssigneeIds.add(a.id);
          for (const dept of task.departments)
            for (const u of dept.users) allTemplateAssigneeIds.add(u.id);
          for (const sub of task.subtasks)
            if (sub.assigneeId) allTemplateAssigneeIds.add(sub.assigneeId);
        }

        const newMemberIds = Array.from(allTemplateAssigneeIds).filter(
          (id) => !memberIdSet.has(id)
        );
        if (newMemberIds.length > 0) {
          await prisma.project.update({
            where: { id: projectId },
            data: { members: { connect: newMemberIds.map((id) => ({ id })) } },
          });
        }

        // Create template columns
        const columnMap = new Map<string, string>();
        for (const tCol of template.columns) {
          const newCol = await prisma.column.create({
            data: {
              name: tCol.name,
              position: tCol.position,
              color: tCol.color,
              isDone: tCol.isDone,
              projectId,
              subprojectId: subproject.id,
            },
          });
          columnMap.set(tCol.id, newCol.id);
        }

        // Clone tasks
        const now = new Date();
        for (const task of template.tasks) {
          const targetColumnId = columnMap.get(task.columnId);
          if (!targetColumnId) continue;

          const maxTaskPos = await prisma.task.aggregate({
            where: { columnId: targetColumnId },
            _max: { position: true },
          });
          const taskPosition = (maxTaskPos._max.position ?? -1) + 1;

          const assigneeIdSet = new Set<string>();
          for (const a of task.assignees) assigneeIdSet.add(a.id);
          for (const dept of task.departments)
            for (const u of dept.users) assigneeIdSet.add(u.id);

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
              subprojectId: subproject.id,
              creatorId: session.user.id,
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
      }
    } else {
      // Create default columns
      await prisma.column.createMany({
        data: DEFAULT_COLUMNS.map((col) => ({
          ...col,
          projectId,
          subprojectId: subproject.id,
        })),
      });
    }

    logActivity({
      projectId,
      subprojectId: subproject.id,
      userId: session.user.id,
      type: ActivityTypes.BOARD_CREATED,
      metadata: { boardName: subproject.name },
    });

    revalidatePath(`/projects/${projectId}`);
    return { success: true, subprojectId: subproject.id };
  } catch {
    return { error: "Failed to create subproject" };
  }
}

export async function updateSubproject(
  subprojectId: string,
  name: string,
  description?: string | null,
  departmentId?: string | null,
  memberIds?: string[]
): Promise<SubprojectState> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  if (!name || name.trim().length === 0) return { error: "Subproject name is required" };

  try {
    const subproject = await prisma.subproject.findUnique({
      where: { id: subprojectId },
      select: { projectId: true },
    });
    if (!subproject) return { error: "Subproject not found" };

    const { hasAccess, isManager } = await getProjectAccess(subproject.projectId, session.user.id);
    if (!hasAccess) return { error: "Access denied" };
    if (!isManager) return { error: "Only managers and admins can update subprojects" };

    await renameSubproject(prisma, subprojectId, name);
    await prisma.subproject.update({
      where: { id: subprojectId },
      data: {
        description: description?.trim() || null,
        departmentId: departmentId || null,
        ...(memberIds !== undefined
          ? { members: { set: memberIds.map((id) => ({ id })) } }
          : {}),
      },
    });

    revalidatePath(`/projects/${subproject.projectId}`);
    revalidatePath(`/projects/${subproject.projectId}/${subprojectId}`);
    return { success: true };
  } catch (e) {
    return structureError(e, "Failed to update subproject");
  }
}

/** The sub-project's "Show on client report" switch. Same access as updateSubproject. */
export async function setSubprojectShowOnReport(
  subprojectId: string,
  on: boolean
): Promise<SubprojectState> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  try {
    const subproject = await prisma.subproject.findUnique({
      where: { id: subprojectId },
      select: { projectId: true },
    });
    if (!subproject) return { error: "Subproject not found" };

    const { hasAccess, isManager } = await getProjectAccess(subproject.projectId, session.user.id);
    if (!hasAccess) return { error: "Access denied" };
    if (!isManager) return { error: "Only managers and admins can update subprojects" };

    await setShowOnReport(prisma, subprojectId, on === true);

    revalidatePath(`/projects/${subproject.projectId}`);
    revalidatePath(`/projects/${subproject.projectId}/${subprojectId}`);
    return { success: true };
  } catch (e) {
    return structureError(e, "Failed to update subproject");
  }
}

export async function deleteSubproject(subprojectId: string): Promise<SubprojectState> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  try {
    const subproject = await prisma.subproject.findUnique({
      where: { id: subprojectId },
      select: { projectId: true },
    });
    if (!subproject) return { error: "Subproject not found" };

    const { hasAccess, isManager } = await getProjectAccess(subproject.projectId, session.user.id);
    if (!hasAccess) return { error: "Access denied" };
    if (!isManager) return { error: "Only managers and admins can delete subprojects" };

    await deleteSubprojectChecked(prisma, subprojectId, { allowSystem: true });

    revalidatePath(`/projects/${subproject.projectId}`);
    return { success: true };
  } catch (e) {
    return structureError(e, "Failed to delete subproject");
  }
}

export async function reorderSubprojects(
  projectId: string,
  orderedIds: string[]
): Promise<SubprojectState> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const { hasAccess, isManager } = await getProjectAccess(projectId, session.user.id);
  if (!hasAccess) return { error: "Access denied" };
  if (!isManager) return { error: "Only managers and admins can reorder subprojects" };

  try {
    await reorderSubprojectsIn(prisma, projectId, orderedIds);

    revalidatePath(`/projects/${projectId}`);
    return { success: true };
  } catch (e) {
    return structureError(e, "Failed to reorder subprojects");
  }
}
