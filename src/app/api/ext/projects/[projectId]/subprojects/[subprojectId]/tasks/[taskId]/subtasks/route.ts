import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string; subprojectId: string; taskId: string }>;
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

async function resolveTask(projectId: string, subprojectId: string, taskId: string) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { id: true, projectId: true, subprojectId: true },
  });
  if (!task || task.projectId !== projectId || task.subprojectId !== subprojectId) return null;
  return task;
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/subprojects/[subprojectId]/tasks/[taskId]/subtasks
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId, taskId } = await params;

  if (!(await resolveTask(projectId, subprojectId, taskId))) {
    return NextResponse.json({ success: false, error: "Task not found" }, { status: 404 });
  }

  const subtasks = await prisma.subtask.findMany({
    where: { taskId },
    select: SUBTASK_SELECT,
    orderBy: { position: "asc" },
  });

  return NextResponse.json({ success: true, data: subtasks });
}

// ---------------------------------------------------------------------------
// POST /api/ext/projects/[projectId]/subprojects/[subprojectId]/tasks/[taskId]/subtasks
// Body: { title, description?, completed?, assigneeId? }
// ---------------------------------------------------------------------------
export async function POST(request: Request, { params }: RouteContext) {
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

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) {
    return NextResponse.json({ success: false, error: "title is required" }, { status: 400 });
  }

  const description = typeof body.description === "string" ? body.description.trim() || null : null;
  const completed = typeof body.completed === "boolean" ? body.completed : false;
  const assigneeId = typeof body.assigneeId === "string" ? body.assigneeId : null;

  const maxPos = await prisma.subtask.aggregate({
    where: { taskId },
    _max: { position: true },
  });
  const position = (maxPos._max.position ?? -1) + 1;

  try {
    const subtask = await prisma.subtask.create({
      data: { title, description, completed, position, taskId, assigneeId },
      select: SUBTASK_SELECT,
    });
    return NextResponse.json({ success: true, data: subtask }, { status: 201 });
  } catch (err) {
    console.error("[API] POST subtask error:", err);
    return NextResponse.json({ success: false, error: "Failed to create subtask" }, { status: 500 });
  }
}
