import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

const DEFAULT_COLUMNS = [
  { name: "To Do",       position: 0, color: "#6366f1" },
  { name: "In Progress", position: 1, color: "#f59e0b" },
  { name: "Done",        position: 2, color: "#22c55e" },
];

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/subprojects
// Lists all subprojects (boards) for a project.
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true },
  });
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  const subprojects = await prisma.subproject.findMany({
    where: { projectId },
    include: {
      departments: { select: { id: true, name: true } },
      members:     { select: { id: true, name: true, email: true } },
      _count:      { select: { tasks: true, columns: true } },
    },
    orderBy: { position: "asc" },
  });

  return NextResponse.json({ success: true, data: subprojects });
}

// ---------------------------------------------------------------------------
// POST /api/ext/projects/[projectId]/subprojects
// Creates a new subproject (board) with default columns.
// Body: { name, description?, departmentIds?, memberIds?, templateId? }
// ---------------------------------------------------------------------------
export async function POST(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const name        = typeof body.name        === "string" ? body.name.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : null;
  const departmentIds = Array.isArray(body.departmentIds)
    ? (body.departmentIds as string[]).filter((id) => typeof id === "string")
    : typeof body.departmentId === "string"
      ? [body.departmentId]   // backward-compat: accept single departmentId too
      : [];
  const memberIds = Array.isArray(body.memberIds)
    ? (body.memberIds as string[]).filter((id) => typeof id === "string")
    : [];
  const templateId = typeof body.templateId === "string" ? body.templateId : null;

  if (!name) {
    return NextResponse.json({ success: false, error: "name is required" }, { status: 400 });
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      ownerId: true,
      departments: { select: { id: true } },
      members:     { select: { id: true } },
    },
  });
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  try {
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
        description: description || null,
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
    if (templateId) {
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

      if (template) {
        // Collect all assignees and departments across template tasks
        const templateAssigneeIds = new Set<string>();
        const templateDeptIds = new Set<string>();
        for (const task of template.tasks) {
          for (const a of task.assignees) templateAssigneeIds.add(a.id);
          for (const dept of task.departments) {
            templateDeptIds.add(dept.id);
            for (const u of dept.users) templateAssigneeIds.add(u.id);
          }
          for (const sub of task.subtasks) {
            if (sub.assigneeId) templateAssigneeIds.add(sub.assigneeId);
          }
        }

        // Apply template assignees + departments to project and subproject
        // (Prisma connect is idempotent — safe to call even if already linked)
        const projectUpdates: Record<string, unknown> = {};
        if (templateAssigneeIds.size > 0)
          projectUpdates.members = { connect: Array.from(templateAssigneeIds).map((id) => ({ id })) };
        if (templateDeptIds.size > 0)
          projectUpdates.departments = { connect: Array.from(templateDeptIds).map((id) => ({ id })) };
        if (Object.keys(projectUpdates).length > 0)
          await prisma.project.update({ where: { id: projectId }, data: projectUpdates });

        const subprojectUpdates: Record<string, unknown> = {};
        if (templateAssigneeIds.size > 0)
          subprojectUpdates.members = { connect: Array.from(templateAssigneeIds).map((id) => ({ id })) };
        if (templateDeptIds.size > 0)
          subprojectUpdates.departments = { connect: Array.from(templateDeptIds).map((id) => ({ id })) };
        if (Object.keys(subprojectUpdates).length > 0)
          await prisma.subproject.update({ where: { id: subproject.id }, data: subprojectUpdates });

        const columnMap = new Map<string, string>();
        for (const tCol of template.columns) {
          const newCol = await prisma.column.create({
            data: {
              name: tCol.name,
              position: tCol.position,
              color: tCol.color,
              projectId,
              subprojectId: subproject.id,
            },
          });
          columnMap.set(tCol.id, newCol.id);
        }

        const now = new Date();
        for (const task of template.tasks) {
          const targetColumnId = columnMap.get(task.columnId);
          if (!targetColumnId) continue;

          let dueDate: Date | null = null;
          if (task.dueDays != null && task.dueDays > 0) {
            dueDate = new Date(now.getTime() + task.dueDays * 24 * 60 * 60 * 1000);
          }

          // Resolve task-level assignees: direct + department members
          const taskAssigneeIds = new Set<string>();
          for (const a of task.assignees) taskAssigneeIds.add(a.id);
          for (const dept of task.departments) {
            for (const u of dept.users) taskAssigneeIds.add(u.id);
          }

          await prisma.task.create({
            data: {
              title: task.title,
              description: task.description,
              position: task.position,
              priority: task.priority,
              dueDate,
              columnId: targetColumnId,
              projectId,
              subprojectId: subproject.id,
              creatorId: project.ownerId,
              ...(taskAssigneeIds.size > 0 && {
                assignees: { connect: Array.from(taskAssigneeIds).map((id) => ({ id })) },
              }),
              subtasks: {
                create: task.subtasks.map((sub) => ({
                  title: sub.title,
                  position: sub.position,
                  ...(sub.assigneeId ? { assigneeId: sub.assigneeId } : {}),
                })),
              },
            },
          });
        }

        templateApplied = true;
      }
    }

    if (!templateApplied) {
      await prisma.column.createMany({
        data: DEFAULT_COLUMNS.map((col) => ({
          ...col,
          projectId,
          subprojectId: subproject.id,
        })),
      });
    }

    return NextResponse.json(
      { success: true, data: { subprojectId: subproject.id, name: subproject.name } },
      { status: 201 }
    );
  } catch (err) {
    console.error("[API] POST /api/ext/projects/.../subprojects error:", err);
    return NextResponse.json({ success: false, error: "Failed to create subproject" }, { status: 500 });
  }
}
