import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string; subprojectId: string; taskId: string; subtaskId: string }>;
}

const SUBTASK_SELECT = {
  id: true,
  title: true,
  description: true,
  completed: true,
  position: true,
  assigneeId: true,
  assignee: { select: { id: true, name: true, email: true, image: true } },
};

async function resolveSubtask(projectId: string, subprojectId: string, taskId: string, subtaskId: string) {
  const subtask = await prisma.subtask.findUnique({
    where: { id: subtaskId },
    select: {
      id: true,
      taskId: true,
      task: { select: { projectId: true, subprojectId: true } },
    },
  });
  if (
    !subtask ||
    subtask.taskId !== taskId ||
    subtask.task.projectId !== projectId ||
    subtask.task.subprojectId !== subprojectId
  ) return null;
  return subtask;
}

// ---------------------------------------------------------------------------
// PATCH /api/ext/.../subtasks/[subtaskId]
// Body: { title?, description?, completed?, assigneeId? }
// ---------------------------------------------------------------------------
export async function PATCH(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId, taskId, subtaskId } = await params;

  if (!(await resolveSubtask(projectId, subprojectId, taskId, subtaskId))) {
    return NextResponse.json({ success: false, error: "Subtask not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const updateData: Record<string, unknown> = {};

  if (typeof body.title === "string") {
    const title = body.title.trim();
    if (!title) return NextResponse.json({ success: false, error: "title cannot be empty" }, { status: 400 });
    updateData.title = title;
  }

  if (body.description !== undefined) {
    updateData.description = body.description === null ? null : String(body.description).trim() || null;
  }

  if (typeof body.completed === "boolean") {
    updateData.completed = body.completed;
  }

  if (body.assigneeId !== undefined) {
    updateData.assigneeId = body.assigneeId === null ? null : String(body.assigneeId);
  }

  if (Object.keys(updateData).length === 0) {
    return NextResponse.json({ success: false, error: "No fields provided to update" }, { status: 400 });
  }

  try {
    const subtask = await prisma.subtask.update({
      where: { id: subtaskId },
      data: updateData,
      select: SUBTASK_SELECT,
    });
    return NextResponse.json({ success: true, data: subtask });
  } catch (err) {
    console.error("[API] PATCH subtask error:", err);
    return NextResponse.json({ success: false, error: "Failed to update subtask" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// DELETE /api/ext/.../subtasks/[subtaskId]
// ---------------------------------------------------------------------------
export async function DELETE(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId, taskId, subtaskId } = await params;

  if (!(await resolveSubtask(projectId, subprojectId, taskId, subtaskId))) {
    return NextResponse.json({ success: false, error: "Subtask not found" }, { status: 404 });
  }

  try {
    await prisma.subtask.delete({ where: { id: subtaskId } });
    return NextResponse.json({ success: true, data: { id: subtaskId } });
  } catch (err) {
    console.error("[API] DELETE subtask error:", err);
    return NextResponse.json({ success: false, error: "Failed to delete subtask" }, { status: 500 });
  }
}
