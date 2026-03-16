import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

// ---------------------------------------------------------------------------
// POST /api/ext/projects/[projectId]/apply-template
// Body: { templateId: string, subprojectId: string }
// Applies a template to a specific subproject (Step 3 of setup workflow).
// ---------------------------------------------------------------------------
export async function POST(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> }
) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const templateId =
    typeof body.templateId === "string" ? body.templateId : "";
  const subprojectId =
    typeof body.subprojectId === "string" ? body.subprojectId : "";

  if (!templateId) {
    return NextResponse.json(
      { success: false, error: "templateId is required" },
      { status: 400 }
    );
  }
  if (!subprojectId) {
    return NextResponse.json(
      { success: false, error: "subprojectId is required" },
      { status: 400 }
    );
  }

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
            subtasks: { orderBy: { position: "asc" } },
          },
        },
      },
    });

    if (!template) {
      return NextResponse.json(
        { success: false, error: "Template not found" },
        { status: 404 }
      );
    }

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, ownerId: true },
    });

    if (!project) {
      return NextResponse.json(
        { success: false, error: "Project not found" },
        { status: 404 }
      );
    }

    // Find the specified subproject and verify it belongs to this project
    const targetSubproject = await prisma.subproject.findUnique({
      where: { id: subprojectId },
      include: { columns: { orderBy: { position: "asc" } } },
    });

    if (!targetSubproject || targetSubproject.projectId !== projectId) {
      return NextResponse.json(
        { success: false, error: "Subproject not found" },
        { status: 404 }
      );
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
    let maxPosition = Math.max(
      -1,
      ...subprojectColumns.map((c) => c.position)
    );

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

      // Get max position in target column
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

      // Calculate due date from dueDays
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
            assignees: {
              connect: Array.from(assigneeIdSet).map((id) => ({ id })),
            },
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

    return NextResponse.json({
      success: true,
      data: { projectId, subprojectId, tasksCreated },
    });
  } catch (err) {
    console.error("[API] POST apply-template error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to apply template" },
      { status: 500 }
    );
  }
}
