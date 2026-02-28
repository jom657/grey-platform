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
// GET /api/ext/projects/[projectId]/overview
// Returns the full details tab (brand, onboarding, notes, credentials,
// checklist, links).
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

  await ensureOverview(projectId);

  const overview = await prisma.projectOverview.findUnique({
    where: { projectId },
    include: {
      credentials: { orderBy: [{ section: "asc" }, { position: "asc" }] },
      checklist:   { orderBy: { position: "asc" } },
      links:       { orderBy: { position: "asc" } },
    },
  });

  return NextResponse.json({ success: true, data: overview });
}

// ---------------------------------------------------------------------------
// PATCH /api/ext/projects/[projectId]/overview
// Updates text fields. All fields are optional.
// Body: { brandColors?, brandFonts?, brandNotes?, onboardingNotes?, notes? }
//   brandColors is a JSON-encoded string[] e.g. '["#ff0000","#00ff00"]'
// ---------------------------------------------------------------------------
export async function PATCH(request: Request, { params }: RouteContext) {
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

  const allowed = ["brandColors", "brandFonts", "brandNotes", "onboardingNotes", "notes"];
  const data: Record<string, string | null> = {};
  for (const key of allowed) {
    if (key in body) {
      data[key] = typeof body[key] === "string" ? (body[key] as string) : null;
    }
  }

  const overview = await prisma.projectOverview.upsert({
    where: { projectId },
    create: { projectId, ...data },
    update: { ...data },
  });

  return NextResponse.json({ success: true, data: overview });
}
