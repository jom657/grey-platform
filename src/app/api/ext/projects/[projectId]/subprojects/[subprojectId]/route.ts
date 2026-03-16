import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string; subprojectId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/subprojects/[subprojectId]
// Returns a single subproject with its columns and task counts.
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId } = await params;

  const subproject = await prisma.subproject.findUnique({
    where: { id: subprojectId },
    include: {
      departments: { select: { id: true, name: true } },
      members:     { select: { id: true, name: true, email: true } },
      columns: {
        orderBy: { position: "asc" },
        select: { id: true, name: true, position: true, color: true, _count: { select: { tasks: true } } },
      },
      _count: { select: { tasks: true } },
    },
  });

  if (!subproject || subproject.projectId !== projectId) {
    return NextResponse.json({ success: false, error: "Subproject not found" }, { status: 404 });
  }

  return NextResponse.json({ success: true, data: subproject });
}

// ---------------------------------------------------------------------------
// PATCH /api/ext/projects/[projectId]/subprojects/[subprojectId]
// Body: { name?, description?, departmentIds?, memberIds? }
// ---------------------------------------------------------------------------
export async function PATCH(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId } = await params;

  const subproject = await prisma.subproject.findUnique({
    where: { id: subprojectId },
    select: { id: true, projectId: true },
  });
  if (!subproject || subproject.projectId !== projectId) {
    return NextResponse.json({ success: false, error: "Subproject not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const data: Record<string, unknown> = {};
  if (typeof body.name        === "string") data.name        = body.name.trim();
  if (typeof body.description === "string") data.description = body.description.trim() || null;

  // Accept departmentIds (array) or legacy single departmentId
  const departmentIds = Array.isArray(body.departmentIds)
    ? (body.departmentIds as string[]).filter((id) => typeof id === "string")
    : "departmentId" in body
      ? typeof body.departmentId === "string" ? [body.departmentId] : []
      : undefined;   // undefined = not provided, skip the update

  const memberIds = Array.isArray(body.memberIds)
    ? (body.memberIds as string[]).filter((id) => typeof id === "string")
    : undefined;

  const updated = await prisma.subproject.update({
    where: { id: subprojectId },
    data: {
      ...data,
      ...(departmentIds !== undefined
        ? { departments: { set: departmentIds.map((id) => ({ id })) } }
        : {}),
      ...(memberIds !== undefined
        ? { members: { set: memberIds.map((id) => ({ id })) } }
        : {}),
    },
  });

  return NextResponse.json({ success: true, data: { subprojectId: updated.id, name: updated.name } });
}

// ---------------------------------------------------------------------------
// DELETE /api/ext/projects/[projectId]/subprojects/[subprojectId]
// Deletes the subproject and all its columns and tasks (cascade).
// ---------------------------------------------------------------------------
export async function DELETE(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId } = await params;

  const subproject = await prisma.subproject.findUnique({
    where: { id: subprojectId },
    select: { id: true, projectId: true },
  });
  if (!subproject || subproject.projectId !== projectId) {
    return NextResponse.json({ success: false, error: "Subproject not found" }, { status: 404 });
  }

  await prisma.subproject.delete({ where: { id: subprojectId } });

  return NextResponse.json({ success: true, data: { deleted: subprojectId } });
}
