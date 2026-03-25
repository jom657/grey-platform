import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import { Priority } from "@prisma/client";

const VALID_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;

interface RouteContext {
  params: Promise<{ projectId: string; subprojectId: string }>;
}

const TASK_INCLUDE = {
  column: { select: { id: true, name: true } },
  assignees: { select: { id: true, name: true, email: true, image: true } },
  departments: { select: { id: true, name: true } },
  subtasks: {
    orderBy: { position: "asc" as const },
    select: {
      id: true,
      title: true,
      description: true,
      completed: true,
      position: true,
      assigneeId: true,
      assignee: { select: { id: true, name: true, email: true } },
    },
  },
  creator: { select: { id: true, name: true, email: true } },
};

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/subprojects/[subprojectId]/tasks
// Lists all tasks in a subproject.
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId } = await params;

  const subproject = await prisma.subproject.findUnique({
    where: { id: subprojectId },
    select: { id: true, projectId: true },
  });
  if (!subproject || subproject.projectId !== projectId) {
    return NextResponse.json({ success: false, error: "Subproject not found" }, { status: 404 });
  }

  const tasks = await prisma.task.findMany({
    where: { subprojectId, projectId },
    include: TASK_INCLUDE,
    orderBy: [{ column: { position: "asc" } }, { position: "asc" }],
  });

  return NextResponse.json({ success: true, data: tasks });
}

// ---------------------------------------------------------------------------
// POST /api/ext/projects/[projectId]/subprojects/[subprojectId]/tasks
// Creates a new task in a subproject.
// Body: { title, description?, priority?, dueDate?, columnId?, columnName?, assigneeIds?, departmentIds? }
// ---------------------------------------------------------------------------
export async function POST(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId } = await params;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) {
    return NextResponse.json({ success: false, error: "title is required" }, { status: 400 });
  }

  const description = typeof body.description === "string" ? body.description.trim() : null;

  const priorityRaw = typeof body.priority === "string" ? body.priority.toUpperCase() : "MEDIUM";
  if (!VALID_PRIORITIES.includes(priorityRaw as Priority)) {
    return NextResponse.json(
      { success: false, error: `priority must be one of: ${VALID_PRIORITIES.join(", ")}` },
      { status: 400 }
    );
  }
  const priority = priorityRaw as Priority;

  let dueDate: Date | null = null;
  if (body.dueDate != null) {
    dueDate = new Date(body.dueDate as string);
    if (isNaN(dueDate.getTime())) {
      return NextResponse.json({ success: false, error: "dueDate is not a valid date" }, { status: 400 });
    }
  }

  const assigneeIds = Array.isArray(body.assigneeIds)
    ? (body.assigneeIds as string[]).filter((id) => typeof id === "string")
    : [];
  const departmentIds = Array.isArray(body.departmentIds)
    ? (body.departmentIds as string[]).filter((id) => typeof id === "string")
    : [];

  // Validate project + subproject
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, ownerId: true },
  });
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  const subproject = await prisma.subproject.findUnique({
    where: { id: subprojectId },
    select: { id: true, projectId: true },
  });
  if (!subproject || subproject.projectId !== projectId) {
    return NextResponse.json({ success: false, error: "Subproject not found" }, { status: 404 });
  }

  // Resolve column
  let columnId = typeof body.columnId === "string" ? body.columnId : null;
  const columnName = typeof body.columnName === "string" ? body.columnName : null;

  if (columnId) {
    const col = await prisma.column.findUnique({ where: { id: columnId }, select: { id: true, subprojectId: true } });
    if (!col || col.subprojectId !== subprojectId) {
      return NextResponse.json({ success: false, error: "columnId not found in this subproject" }, { status: 400 });
    }
  } else if (columnName) {
    const col = await prisma.column.findFirst({
      where: {
        subprojectId,
        name: { equals: columnName, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (!col) {
      return NextResponse.json({ success: false, error: `Column "${columnName}" not found` }, { status: 400 });
    }
    columnId = col.id;
  } else {
    // Default: first column by position
    const col = await prisma.column.findFirst({
      where: { subprojectId },
      orderBy: { position: "asc" },
      select: { id: true },
    });
    if (!col) {
      return NextResponse.json({ success: false, error: "No columns found in this subproject" }, { status: 400 });
    }
    columnId = col.id;
  }

  // Calculate position
  const maxPos = await prisma.task.aggregate({
    where: { columnId },
    _max: { position: true },
  });
  const position = (maxPos._max.position ?? -1) + 1;

  try {
    const task = await prisma.task.create({
      data: {
        title,
        description,
        priority,
        dueDate,
        position,
        columnId,
        projectId,
        subprojectId,
        creatorId: project.ownerId,
        ...(assigneeIds.length > 0 && {
          assignees: { connect: assigneeIds.map((id) => ({ id })) },
        }),
        ...(departmentIds.length > 0 && {
          departments: { connect: departmentIds.map((id) => ({ id })) },
        }),
      },
      include: TASK_INCLUDE,
    });

    return NextResponse.json({ success: true, data: task }, { status: 201 });
  } catch (err) {
    console.error("[API] POST tasks error:", err);
    return NextResponse.json({ success: false, error: "Failed to create task" }, { status: 500 });
  }
}
