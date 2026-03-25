import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import { Priority } from "@prisma/client";

const VALID_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;

interface RouteContext {
  params: Promise<{ projectId: string; subprojectId: string; taskId: string }>;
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

async function resolveTask(projectId: string, subprojectId: string, taskId: string) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { id: true, projectId: true, subprojectId: true },
  });
  if (!task || task.projectId !== projectId || task.subprojectId !== subprojectId) return null;
  return task;
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/subprojects/[subprojectId]/tasks/[taskId]
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId, taskId } = await params;

  if (!(await resolveTask(projectId, subprojectId, taskId))) {
    return NextResponse.json({ success: false, error: "Task not found" }, { status: 404 });
  }

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: TASK_INCLUDE,
  });

  return NextResponse.json({ success: true, data: task });
}

// ---------------------------------------------------------------------------
// PATCH /api/ext/projects/[projectId]/subprojects/[subprojectId]/tasks/[taskId]
// Body: { title?, description?, priority?, dueDate?, columnId?, columnName?, assigneeIds?, departmentIds? }
// ---------------------------------------------------------------------------
export async function PATCH(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId, taskId } = await params;

  if (!(await resolveTask(projectId, subprojectId, taskId))) {
    return NextResponse.json({ success: false, error: "Task not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  // Build update data incrementally
  const updateData: Record<string, unknown> = {};

  if (typeof body.title === "string") {
    const title = body.title.trim();
    if (!title) return NextResponse.json({ success: false, error: "title cannot be empty" }, { status: 400 });
    updateData.title = title;
  }

  if (body.description !== undefined) {
    updateData.description = body.description === null ? null : String(body.description).trim() || null;
  }

  if (body.priority !== undefined) {
    const p = String(body.priority).toUpperCase();
    if (!VALID_PRIORITIES.includes(p as Priority)) {
      return NextResponse.json(
        { success: false, error: `priority must be one of: ${VALID_PRIORITIES.join(", ")}` },
        { status: 400 }
      );
    }
    updateData.priority = p as Priority;
  }

  if (body.dueDate !== undefined) {
    if (body.dueDate === null) {
      updateData.dueDate = null;
    } else {
      const d = new Date(body.dueDate as string);
      if (isNaN(d.getTime())) {
        return NextResponse.json({ success: false, error: "dueDate is not a valid date" }, { status: 400 });
      }
      updateData.dueDate = d;
    }
  }

  // Column change
  if (body.columnId !== undefined || body.columnName !== undefined) {
    let newColumnId: string | null = null;

    if (typeof body.columnId === "string") {
      const col = await prisma.column.findUnique({
        where: { id: body.columnId },
        select: { id: true, subprojectId: true },
      });
      if (!col || col.subprojectId !== subprojectId) {
        return NextResponse.json({ success: false, error: "columnId not found in this subproject" }, { status: 400 });
      }
      newColumnId = col.id;
    } else if (typeof body.columnName === "string") {
      const col = await prisma.column.findFirst({
        where: { subprojectId, name: { equals: body.columnName, mode: "insensitive" } },
        select: { id: true },
      });
      if (!col) {
        return NextResponse.json({ success: false, error: `Column "${body.columnName}" not found` }, { status: 400 });
      }
      newColumnId = col.id;
    }

    if (newColumnId) updateData.columnId = newColumnId;
  }

  // Assignees — full replace
  if (Array.isArray(body.assigneeIds)) {
    const ids = (body.assigneeIds as string[]).filter((id) => typeof id === "string");
    updateData.assignees = { set: ids.map((id) => ({ id })) };
  }

  // Departments — full replace
  if (Array.isArray(body.departmentIds)) {
    const ids = (body.departmentIds as string[]).filter((id) => typeof id === "string");
    updateData.departments = { set: ids.map((id) => ({ id })) };
  }

  try {
    const task = await prisma.task.update({
      where: { id: taskId },
      data: updateData,
      include: TASK_INCLUDE,
    });
    return NextResponse.json({ success: true, data: task });
  } catch (err) {
    console.error("[API] PATCH task error:", err);
    return NextResponse.json({ success: false, error: "Failed to update task" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// DELETE /api/ext/projects/[projectId]/subprojects/[subprojectId]/tasks/[taskId]
// ---------------------------------------------------------------------------
export async function DELETE(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId, taskId } = await params;

  if (!(await resolveTask(projectId, subprojectId, taskId))) {
    return NextResponse.json({ success: false, error: "Task not found" }, { status: 404 });
  }

  try {
    await prisma.task.delete({ where: { id: taskId } });
    return NextResponse.json({ success: true, data: { id: taskId } });
  } catch (err) {
    console.error("[API] DELETE task error:", err);
    return NextResponse.json({ success: false, error: "Failed to delete task" }, { status: 500 });
  }
}
