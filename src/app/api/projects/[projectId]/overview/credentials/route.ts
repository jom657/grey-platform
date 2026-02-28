import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess, ensureOverview } from "@/lib/project-api";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/projects/[projectId]/overview/credentials
// ---------------------------------------------------------------------------
export async function GET(_req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const overview = await ensureOverview(projectId);
  const credentials = await prisma.overviewCredential.findMany({
    where: { overviewId: overview.id },
    orderBy: [{ section: "asc" }, { position: "asc" }],
  });

  return NextResponse.json({ success: true, data: credentials });
}

// ---------------------------------------------------------------------------
// POST /api/projects/[projectId]/overview/credentials
// Body: { section, label, url?, username?, password?, notes? }
// ---------------------------------------------------------------------------
export async function POST(req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const section = typeof body.section === "string" ? body.section.trim() : "";
  const label   = typeof body.label   === "string" ? body.label.trim()   : "";
  if (!section) return NextResponse.json({ error: "section is required" }, { status: 400 });
  if (!label)   return NextResponse.json({ error: "label is required" },   { status: 400 });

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
