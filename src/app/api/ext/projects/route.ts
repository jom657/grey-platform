import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

const DEFAULT_COLUMNS = [
  { name: "To Do", position: 0, color: "#6366f1" },
  { name: "In Progress", position: 1, color: "#f59e0b" },
  { name: "Done", position: 2, color: "#22c55e" },
];

// ---------------------------------------------------------------------------
// POST /api/ext/projects — Create a project
// ---------------------------------------------------------------------------
export async function POST(request: Request) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : null;
  const ownerId = typeof body.ownerId === "string" ? body.ownerId : "";
  const memberIds = Array.isArray(body.memberIds)
    ? (body.memberIds as string[]).filter((id) => typeof id === "string")
    : [];
  const departmentIds = Array.isArray(body.departmentIds)
    ? (body.departmentIds as string[]).filter((id) => typeof id === "string")
    : [];
  const templateId =
    typeof body.templateId === "string" ? body.templateId : null;

  // --- Validation ---
  if (!name) {
    return NextResponse.json(
      { success: false, error: "Project name is required" },
      { status: 400 }
    );
  }
  if (!ownerId) {
    return NextResponse.json(
      { success: false, error: "ownerId is required" },
      { status: 400 }
    );
  }

  try {
    // Verify owner exists and is active
    const owner = await prisma.user.findUnique({
      where: { id: ownerId },
      select: { id: true, isActive: true },
    });
    if (!owner || !owner.isActive) {
      return NextResponse.json(
        { success: false, error: "Owner not found or inactive" },
        { status: 404 }
      );
    }

    // Resolve department members
    let deptMemberIds: string[] = [];
    if (departmentIds.length > 0) {
      const deptUsers = await prisma.user.findMany({
        where: {
          departments: { some: { id: { in: departmentIds } } },
          isActive: true,
        },
        select: { id: true },
      });
      deptMemberIds = deptUsers.map((u) => u.id);
    }

    // Deduplicated member list (always includes owner)
    const allMemberIds = [
      ...new Set([ownerId, ...memberIds, ...deptMemberIds]),
    ];

    // Fetch template if provided
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let templateData: any = null;

    if (templateId) {
      templateData = await prisma.projectTemplate.findUnique({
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

      if (!templateData) {
        return NextResponse.json(
          { success: false, error: "Template not found" },
          { status: 404 }
        );
      }
    }

    // Create the project
    const columnsToCreate = templateData
      ? templateData.columns.map((col: { name: string; position: number; color: string }) => ({
          name: col.name,
          position: col.position,
          color: col.color,
        }))
      : DEFAULT_COLUMNS;

    const project = await prisma.project.create({
      data: {
        name,
        description: description || null,
        ownerId,
        members: {
          connect: allMemberIds.map((id) => ({ id })),
        },
        ...(departmentIds.length > 0 && {
          departments: {
            connect: departmentIds.map((id) => ({ id })),
          },
        }),
      },
    });

    // Create the default "General" subproject
    const subproject = await prisma.subproject.create({
      data: { name: "General", position: 0, projectId: project.id },
    });

    // Create columns with subprojectId
    await prisma.column.createMany({
      data: columnsToCreate.map((col: { name: string; position: number; color: string }) => ({
        ...col,
        projectId: project.id,
        subprojectId: subproject.id,
      })),
    });

    // Clone template tasks if a template was selected
    if (templateData && templateData.tasks.length > 0) {
      const createdColumns = await prisma.column.findMany({
        where: { subprojectId: subproject.id },
        orderBy: { position: "asc" },
        select: { id: true },
      });

      const columnMap = new Map<string, string>();
      templateData.columns.forEach((tCol: { id: string }, index: number) => {
        if (createdColumns[index]) {
          columnMap.set(tCol.id, createdColumns[index].id);
        }
      });

      const memberIdSet = new Set(allMemberIds);

      // Collect all assignee IDs from template tasks
      const allTemplateAssigneeIds = new Set<string>();
      for (const task of templateData.tasks) {
        for (const a of task.assignees) allTemplateAssigneeIds.add(a.id);
        for (const dept of task.departments) {
          for (const u of dept.users) allTemplateAssigneeIds.add(u.id);
        }
        for (const sub of task.subtasks) {
          if (sub.assigneeId) allTemplateAssigneeIds.add(sub.assigneeId);
        }
      }

      // Auto-add template assignees as project members
      const newMemberIds = Array.from(allTemplateAssigneeIds).filter(
        (id) => !memberIdSet.has(id)
      );
      if (newMemberIds.length > 0) {
        await prisma.project.update({
          where: { id: project.id },
          data: { members: { connect: newMemberIds.map((id) => ({ id })) } },
        });
      }

      const now = new Date();

      for (const task of templateData.tasks) {
        const targetColumnId = columnMap.get(task.columnId);
        if (!targetColumnId) continue;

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
            position: task.position,
            priority: task.priority,
            dueDate,
            columnId: targetColumnId,
            projectId: project.id,
            subprojectId: subproject.id,
            creatorId: ownerId,
            ...(assigneeIdSet.size > 0 && {
              assignees: {
                connect: Array.from(assigneeIdSet).map((id) => ({ id })),
              },
            }),
            subtasks: {
              create: task.subtasks.map((sub: { title: string; position: number; assigneeId: string | null }) => ({
                title: sub.title,
                position: sub.position,
                assigneeId: sub.assigneeId ?? null,
              })),
            },
          },
        });
      }
    }

    return NextResponse.json(
      { success: true, data: { projectId: project.id } },
      { status: 201 }
    );
  } catch (err) {
    console.error("[API] POST /api/ext/projects error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to create project" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects?q=...&limit=20 — Search projects by name
// ---------------------------------------------------------------------------
export async function GET(request: Request) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim() ?? "";
  const limitParam = parseInt(searchParams.get("limit") ?? "20", 10);
  const limit = Math.max(1, Math.min(isNaN(limitParam) ? 20 : limitParam, 100));

  if (!q) {
    return NextResponse.json(
      { success: false, error: "Search query 'q' is required" },
      { status: 400 }
    );
  }

  try {
    const projects = await prisma.project.findMany({
      where: {
        name: { equals: q, mode: "insensitive" },
      },
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        ownerId: true,
        owner: { select: { name: true } },
        createdAt: true,
      },
      orderBy: { name: "asc" },
      take: limit,
    });

    const data = projects.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      status: p.status,
      ownerId: p.ownerId,
      ownerName: p.owner.name,
      createdAt: p.createdAt.toISOString(),
    }));

    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error("[API] GET /api/ext/projects error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to search projects" },
      { status: 500 }
    );
  }
}
