import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess, ensureOverview } from "@/lib/project-api";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/projects/[projectId]/overview/checklist
// ---------------------------------------------------------------------------
export async function GET(_req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const overview = await ensureOverview(projectId);
  const items = await prisma.overviewChecklistItem.findMany({
    where: { overviewId: overview.id },
    orderBy: { position: "asc" },
  });

  return NextResponse.json({ success: true, data: items });
}

// ---------------------------------------------------------------------------
// POST /api/projects/[projectId]/overview/checklist
// Body: { title }
// ---------------------------------------------------------------------------
export async function POST(req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return NextResponse.json({ error: "title is required" }, { status: 400 });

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
