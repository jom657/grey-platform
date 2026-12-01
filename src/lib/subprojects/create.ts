import prisma from "@/lib/prisma";

export const DEFAULT_SUBPROJECT_COLUMNS = [
  { name: "To Do", position: 0, color: "#6366f1" },
  { name: "In Progress", position: 1, color: "#f59e0b" },
  { name: "Done", position: 2, color: "#22c55e", isDone: true },
];

export class SubprojectValidationError extends Error {
  constructor(message: string, public statusCode: 400 | 404) {
    super(message);
    this.name = "SubprojectValidationError";
  }
}

export interface ApplyTemplateInput {
  projectId: string;
  subprojectId: string;
  templateId: string;
}

export interface ApplyTemplateResult {
  projectId: string;
  subprojectId: string;
  tasksCreated: number;
}

/**
 * Apply a project template's columns + tasks + subtasks to an existing
 * subproject. Columns are matched against the subproject's existing columns by
 * name (case-insensitive); unmatched template columns are created fresh.
 * Template assignees + departments are connected (idempotently) to both the
 * project and the subproject.
 *
 * Throws SubprojectValidationError(404) when the template, project, or
 * subproject can't be resolved (or the subproject doesn't belong to the
 * project). Any other failure propagates (callers map to 500).
 *
 * Shared by the external REST route and the MCP tool so the write path can't
 * drift apart (the templates/create.ts pattern).
 */
export async function applyTemplateToSubproject(
  input: ApplyTemplateInput
): Promise<ApplyTemplateResult> {
  const { projectId, subprojectId, templateId } = input;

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
          subtasks: { orderBy: { position: "asc" } },
        },
      },
    },
  });
  if (!template) {
    throw new SubprojectValidationError("Template not found", 404);
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, ownerId: true },
  });
  if (!project) {
    throw new SubprojectValidationError("Project not found", 404);
  }

  const targetSubproject = await prisma.subproject.findUnique({
    where: { id: subprojectId },
    include: { columns: { orderBy: { position: "asc" } } },
  });
  if (!targetSubproject || targetSubproject.projectId !== projectId) {
    throw new SubprojectValidationError("Subproject not found", 404);
  }

  const subprojectColumns = targetSubproject.columns;

  // Collect all assignee IDs and department IDs from template tasks
  const allTemplateAssigneeIds = new Set<string>();
  const allTemplateDeptIds = new Set<string>();
  for (const task of template.tasks) {
    for (const a of task.assignees) allTemplateAssigneeIds.add(a.id);
    for (const dept of task.departments) {
      allTemplateDeptIds.add(dept.id);
      for (const u of dept.users) allTemplateAssigneeIds.add(u.id);
    }
    for (const sub of task.subtasks) {
      if (sub.assigneeId) allTemplateAssigneeIds.add(sub.assigneeId);
    }
  }

  // Apply template assignees + departments to both project and subproject
  // (Prisma connect is idempotent — safe even if already linked)
  const projectUpdates: Record<string, unknown> = {};
  if (allTemplateAssigneeIds.size > 0)
    projectUpdates.members = { connect: Array.from(allTemplateAssigneeIds).map((id) => ({ id })) };
  if (allTemplateDeptIds.size > 0)
    projectUpdates.departments = { connect: Array.from(allTemplateDeptIds).map((id) => ({ id })) };
  if (Object.keys(projectUpdates).length > 0)
    await prisma.project.update({ where: { id: projectId }, data: projectUpdates });

  const subprojectUpdates: Record<string, unknown> = {};
  if (allTemplateAssigneeIds.size > 0)
    subprojectUpdates.members = { connect: Array.from(allTemplateAssigneeIds).map((id) => ({ id })) };
  if (allTemplateDeptIds.size > 0)
    subprojectUpdates.departments = { connect: Array.from(allTemplateDeptIds).map((id) => ({ id })) };
  if (Object.keys(subprojectUpdates).length > 0)
    await prisma.subproject.update({ where: { id: subprojectId }, data: subprojectUpdates });

  // Build column map: match by name (case-insensitive) or create new
  const columnMap = new Map<string, string>();
  let maxPosition = Math.max(-1, ...subprojectColumns.map((c) => c.position));

  for (const tCol of template.columns) {
    const existing = subprojectColumns.find(
      (c) => c.name.toLowerCase() === tCol.name.toLowerCase()
    );
    if (existing) {
      columnMap.set(tCol.id, existing.id);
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
  let tasksCreated = 0;

  for (const task of template.tasks) {
    const targetColumnId = columnMap.get(task.columnId);
    if (!targetColumnId) continue;

    const maxTaskPos = await prisma.task.aggregate({
      where: { columnId: targetColumnId },
      _max: { position: true },
    });
    const taskPosition = (maxTaskPos._max.position ?? -1) + 1;

    // Resolve assignees: direct + department members
    const assigneeIdSet = new Set<string>();
    for (const a of task.assignees) assigneeIdSet.add(a.id);
    for (const dept of task.departments) {
      for (const u of dept.users) assigneeIdSet.add(u.id);
    }

    let dueDate: Date | null = null;
    if (task.dueDays != null && task.dueDays > 0) {
      dueDate = new Date(now.getTime() + task.dueDays * 24 * 60 * 60 * 1000);
    }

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
        creatorId: project.ownerId,
        ...(assigneeIdSet.size > 0 && {
          assignees: { connect: Array.from(assigneeIdSet).map((id) => ({ id })) },
        }),
        subtasks: {
          create: task.subtasks.map((sub) => ({
            title: sub.title,
            position: sub.position,
            assigneeId: sub.assigneeId ?? null,
          })),
        },
      },
    });
    tasksCreated++;
  }

  return { projectId, subprojectId, tasksCreated };
}

export interface CreateSubprojectInput {
  projectId: string;
  name: string;
  description?: string | null;
  /** Department IDs to attach. Active members are folded into the subproject + project. */
  departmentIds?: string[];
  /** Explicit member IDs to attach to the subproject. */
  memberIds?: string[];
  /** Optional template to apply on creation. When omitted, default columns are seeded. */
  templateId?: string | null;
}

export interface CreateSubprojectResult {
  subprojectId: string;
  name: string;
  templateApplied: boolean;
  tasksCreated: number;
}

/**
 * Create a new subproject (board) inside a project. When `templateId` is
 * supplied the template's columns + tasks are applied; otherwise the default
 * To Do / In Progress / Done columns are seeded.
 *
 * Throws SubprojectValidationError(400) when `name` is blank, and (404) when
 * the project or — if supplied — the templateId can't be resolved.
 *
 * Shared by the external REST route and the MCP tool.
 */
export async function createSubproject(
  input: CreateSubprojectInput
): Promise<CreateSubprojectResult> {
  const { projectId, templateId } = input;
  const name = input.name.trim();
  const description =
    typeof input.description === "string" ? input.description.trim() || null : null;
  const departmentIds = (input.departmentIds ?? []).filter(
    (id) => typeof id === "string"
  );
  const memberIds = (input.memberIds ?? []).filter((id) => typeof id === "string");

  if (!name) {
    throw new SubprojectValidationError("name is required", 400);
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      ownerId: true,
      departments: { select: { id: true } },
      members: { select: { id: true } },
    },
  });
  if (!project) {
    throw new SubprojectValidationError("Project not found", 404);
  }

  // Validate the template up front so a bad id fails before we create an
  // orphan board (the REST route used to silently fall back to default columns).
  if (templateId) {
    const tpl = await prisma.projectTemplate.findUnique({
      where: { id: templateId },
      select: { id: true },
    });
    if (!tpl) {
      throw new SubprojectValidationError("Template not found", 404);
    }
  }

  // Resolve active members of all provided departments
  let deptMemberIds: string[] = [];
  if (departmentIds.length > 0) {
    const existingDeptIds = new Set(project.departments.map((d) => d.id));
    const newToProject = departmentIds.filter((id) => !existingDeptIds.has(id));

    const deptUsers = await prisma.user.findMany({
      where: { departments: { some: { id: { in: departmentIds } } }, isActive: true },
      select: { id: true },
    });
    deptMemberIds = deptUsers.map((u) => u.id);

    // Add missing departments + their members to the project
    const existingMemberIds = new Set(project.members.map((m) => m.id));
    const newToProjectMembers = deptMemberIds.filter((id) => !existingMemberIds.has(id));
    if (newToProject.length > 0 || newToProjectMembers.length > 0) {
      await prisma.project.update({
        where: { id: projectId },
        data: {
          ...(newToProject.length > 0
            ? { departments: { connect: newToProject.map((id) => ({ id })) } }
            : {}),
          ...(newToProjectMembers.length > 0
            ? { members: { connect: newToProjectMembers.map((id) => ({ id })) } }
            : {}),
        },
      });
    }
  }

  // All members for the subproject: explicitly provided + dept members
  const allSubprojectMemberIds = [...new Set([...memberIds, ...deptMemberIds])];

  const maxPos = await prisma.subproject.aggregate({
    where: { projectId },
    _max: { position: true },
  });

  const subproject = await prisma.subproject.create({
    data: {
      name,
      description,
      position: (maxPos._max.position ?? -1) + 1,
      projectId,
      ...(departmentIds.length > 0
        ? { departments: { connect: departmentIds.map((id) => ({ id })) } }
        : {}),
      ...(allSubprojectMemberIds.length > 0
        ? { members: { connect: allSubprojectMemberIds.map((id) => ({ id })) } }
        : {}),
    },
  });

  let templateApplied = false;
  let tasksCreated = 0;
  if (templateId) {
    const result = await applyTemplateToSubproject({
      projectId,
      subprojectId: subproject.id,
      templateId,
    });
    templateApplied = true;
    tasksCreated = result.tasksCreated;
  } else {
    await prisma.column.createMany({
      data: DEFAULT_SUBPROJECT_COLUMNS.map((col) => ({
        ...col,
        projectId,
        subprojectId: subproject.id,
      })),
    });
  }

  return {
    subprojectId: subproject.id,
    name: subproject.name,
    templateApplied,
    tasksCreated,
  };
}
