import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess, ensureOverview } from "@/lib/project-api";
import { upsertClientAccountForProject } from "@/lib/clients/upsert";
import { redactCredential, redactSectionDataString } from "@/lib/vault/redact";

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

  return NextResponse.json({
    success: true,
    // Never return credential passwords — see src/lib/vault/redact.ts.
    data: overview
      ? {
          ...overview,
          sectionData: redactSectionDataString(overview.sectionData),
          credentials: overview.credentials.map(redactCredential),
        }
      : overview,
  });
}

// ---------------------------------------------------------------------------
// PATCH /api/projects/[projectId]/overview
// Updates Client Details (sectionData.frontPage) and Quick Links
// (sectionData.quickLinks) fields. All fields are optional — only provided
// keys are merged/overwritten. Each incoming key is routed to the correct
// section automatically based on FRONT_PAGE_FIELDS / QUICK_LINKS_FIELDS.
// ---------------------------------------------------------------------------
const FRONT_PAGE_FIELDS = [
  "clientName", "projectType", "website", "companyName", "businessAddress",
  "startDate", "businessEmail", "serviceArea", "businessPhone", "services",
  "businessDescription",
] as const;

const QUICK_LINKS_FIELDS = [
  "clientPhotos", "customReviewUrl", "dashboardLink",
  "gmbUrl", "bingPlacesUrl", "appleMapsUrl", "googleDriveUrl",
  "ghlUrl", "calendarLink", "adviceLocalUrl",
] as const;

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const pick = (keys: readonly string[]) => {
    const out: Record<string, string | null> = {};
    for (const key of keys) {
      if (key in body) {
        out[key] = typeof body[key] === "string" ? (body[key] as string) : null;
      }
    }
    return out;
  };

  const frontPageFields = pick(FRONT_PAGE_FIELDS);
  const quickLinksFields = pick(QUICK_LINKS_FIELDS);

  const existing = await prisma.projectOverview.findUnique({
    where: { projectId },
    select: { sectionData: true },
  });
  const current = existing?.sectionData
    ? (JSON.parse(existing.sectionData) as Record<string, unknown>)
    : {};
  const currentFrontPage = (current.frontPage as Record<string, string>) ?? {};
  const currentQuickLinks = (current.quickLinks as Record<string, string>) ?? {};
  const merged = {
    ...current,
    frontPage: { ...currentFrontPage, ...frontPageFields },
    quickLinks: { ...currentQuickLinks, ...quickLinksFields },
  };

  await prisma.projectOverview.upsert({
    where: { projectId },
    create: { projectId, sectionData: JSON.stringify(merged) },
    update: { sectionData: JSON.stringify(merged) },
  });

  // Mirror identity/contact into the central ClientAccount (no-op for internal
  // projects). Never blocks the response.
  if (Object.keys(frontPageFields).length > 0) {
    try {
      await upsertClientAccountForProject(projectId);
    } catch (err) {
      console.error("[clients] ClientAccount sync failed:", (err as Error).message);
    }
  }

  return NextResponse.json({
    success: true,
    data: { frontPage: merged.frontPage, quickLinks: merged.quickLinks },
  });
}
