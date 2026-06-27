import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import { parseServiceSelections, addProjectServices } from "@/lib/onboarding/services";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/services
// Returns the project's purchased service codes.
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

  const rows = await prisma.projectService.findMany({
    where: { projectId },
    select: { code: true },
    orderBy: { code: "asc" },
  });

  return NextResponse.json({ success: true, data: { services: rows.map((r) => r.code) } });
}

// ---------------------------------------------------------------------------
// PUT /api/ext/projects/[projectId]/services
// Body: { services: string[] } — ServiceCode strings, e.g. ["SEO","PPC_GOOGLE"].
// Idempotent: adds any missing services; never removes. Unknown codes → 400.
// Used by n8n to set services after project creation (or to add later).
// ---------------------------------------------------------------------------
export async function PUT(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true },
  });
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const { valid, invalid } = parseServiceSelections(body.services);
  if (invalid.length > 0) {
    return NextResponse.json(
      { success: false, error: `Unknown service/package: ${invalid.join(", ")}` },
      { status: 400 }
    );
  }

  const added = await addProjectServices(projectId, valid);

  const rows = await prisma.projectService.findMany({
    where: { projectId },
    select: { code: true, packageKey: true },
    orderBy: { code: "asc" },
  });

  return NextResponse.json({
    success: true,
    data: { services: rows.map((r) => ({ code: r.code, package: r.packageKey })), added },
  });
}
