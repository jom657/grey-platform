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
// Updates text fields. All fields optional.
// Body: { brandColors?, brandFonts?, brandNotes?, onboardingNotes?, notes? }
//   brandColors is a JSON-encoded string[] (e.g. '["#ff0000","#00ff00"]')
// ---------------------------------------------------------------------------
export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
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
