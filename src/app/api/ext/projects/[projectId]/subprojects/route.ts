import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import {
  createSubproject,
  SubprojectValidationError,
} from "@/lib/subprojects/create";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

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

  const departmentIds = Array.isArray(body.departmentIds)
    ? (body.departmentIds as string[]).filter((id) => typeof id === "string")
    : typeof body.departmentId === "string"
      ? [body.departmentId]   // backward-compat: accept single departmentId too
      : [];
  const memberIds = Array.isArray(body.memberIds)
    ? (body.memberIds as string[]).filter((id) => typeof id === "string")
    : [];

  try {
    const data = await createSubproject({
      projectId,
      name: typeof body.name === "string" ? body.name : "",
      description: typeof body.description === "string" ? body.description : null,
      departmentIds,
      memberIds,
      templateId: typeof body.templateId === "string" ? body.templateId : null,
    });
    return NextResponse.json(
      { success: true, data: { subprojectId: data.subprojectId, name: data.name } },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof SubprojectValidationError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.statusCode }
      );
    }
    console.error("[API] POST /api/ext/projects/.../subprojects error:", err);
    return NextResponse.json({ success: false, error: "Failed to create subproject" }, { status: 500 });
  }
}
