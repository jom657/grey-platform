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
// Updates the Client Details tab fields (stored in sectionData.frontPage).
// All fields are optional — only provided keys are merged/overwritten.
// Body: any subset of Client Details fields (see docs for full list).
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

  // Only Client Details (frontPage) fields are accepted
  const allowed = [
    "clientName", "projectType", "website", "companyName", "businessAddress",
    "startDate", "businessEmail", "serviceArea", "businessPhone", "services",
    "businessDescription", "clientPhotos", "customReviewUrl", "dashboardLink",
    "gmbUrl", "bingPlacesUrl", "appleMapsUrl", "googleDriveUrl",
    "topKeywords", "topCompetitors",
  ];

  const fields: Record<string, string | null> = {};
  for (const key of allowed) {
    if (key in body) {
      fields[key] = typeof body[key] === "string" ? (body[key] as string) : null;
    }
  }

  // Merge into sectionData.frontPage, preserving all other sections
  const existing = await prisma.projectOverview.findUnique({
    where: { projectId },
    select: { sectionData: true },
  });
  const current = existing?.sectionData
    ? (JSON.parse(existing.sectionData) as Record<string, unknown>)
    : {};
  const currentFrontPage = (current.frontPage as Record<string, string>) ?? {};
  const merged = { ...current, frontPage: { ...currentFrontPage, ...fields } };

  await prisma.projectOverview.upsert({
    where: { projectId },
    create: { projectId, sectionData: JSON.stringify(merged) },
    update: { sectionData: JSON.stringify(merged) },
  });

  return NextResponse.json({ success: true, data: { frontPage: merged.frontPage } });
}
