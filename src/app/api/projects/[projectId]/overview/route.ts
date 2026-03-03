import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess, ensureOverview } from "@/lib/project-api";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/projects/[projectId]/overview
// Returns the full overview with all child sections.
// ---------------------------------------------------------------------------
export async function GET(_req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  await ensureOverview(projectId);

  const overview = await prisma.projectOverview.findUnique({
    where: { projectId },
    include: {
      credentials: { orderBy: [{ section: "asc" }, { position: "asc" }] },
      checklist:   { orderBy: { position: "asc" } },
      links:       { orderBy: { position: "asc" } },
      files: {
        orderBy: { createdAt: "asc" },
        include: { uploadedBy: { select: { id: true, name: true, email: true } } },
      },
    },
  });

  return NextResponse.json({ success: true, data: overview });
}

// ---------------------------------------------------------------------------
// PATCH /api/projects/[projectId]/overview
// Updates the Client Details tab fields (stored in sectionData.frontPage).
// All fields are optional — only provided keys are merged/overwritten.
// Body: any subset of Client Details fields (see docs for full list).
// ---------------------------------------------------------------------------
export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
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
