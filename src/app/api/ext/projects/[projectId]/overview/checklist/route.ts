import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

async function ensureOverview(projectId: string) {
  return prisma.projectOverview.upsert({
    where: { projectId },
    create: { projectId },
    update: {},
  });
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/overview/checklist
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  const overview = await ensureOverview(projectId);
  const items = await prisma.overviewChecklistItem.findMany({
    where: { overviewId: overview.id },
    orderBy: { position: "asc" },
  });

  return NextResponse.json({ success: true, data: items });
}

// ---------------------------------------------------------------------------
// POST /api/ext/projects/[projectId]/overview/checklist
// Body: { title }
// ---------------------------------------------------------------------------
export async function POST(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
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

  const overview = await ensureOverview(projectId);

  const max = await prisma.overviewChecklistItem.aggregate({
    where: { overviewId: overview.id },
    _max: { position: true },
  });

  const item = await prisma.overviewChecklistItem.create({
    data: {
      overviewId: overview.id,
      title,
      position: (max._max.position ?? -1) + 1,
    },
  });

  return NextResponse.json({ success: true, data: item }, { status: 201 });
}
