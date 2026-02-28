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
// GET /api/ext/projects/[projectId]/overview/credentials
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  const overview = await ensureOverview(projectId);
  const credentials = await prisma.overviewCredential.findMany({
    where: { overviewId: overview.id },
    orderBy: [{ section: "asc" }, { position: "asc" }],
  });

  return NextResponse.json({ success: true, data: credentials });
}

// ---------------------------------------------------------------------------
// POST /api/ext/projects/[projectId]/overview/credentials
// Body: { section, label, url?, username?, password?, notes? }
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

  const section = typeof body.section === "string" ? body.section.trim() : "";
  const label   = typeof body.label   === "string" ? body.label.trim()   : "";

  if (!section) return NextResponse.json({ success: false, error: "section is required" }, { status: 400 });
  if (!label)   return NextResponse.json({ success: false, error: "label is required" },   { status: 400 });

  const overview = await ensureOverview(projectId);

  const max = await prisma.overviewCredential.aggregate({
    where: { overviewId: overview.id },
    _max: { position: true },
  });

  const credential = await prisma.overviewCredential.create({
    data: {
      overviewId: overview.id,
      section,
      label,
      url:      typeof body.url      === "string" ? body.url      : null,
      username: typeof body.username === "string" ? body.username : null,
      password: typeof body.password === "string" ? body.password : null,
      notes:    typeof body.notes    === "string" ? body.notes    : null,
      position: (max._max.position ?? -1) + 1,
    },
  });

  return NextResponse.json({ success: true, data: credential }, { status: 201 });
}
