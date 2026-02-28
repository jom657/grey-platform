import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess, ensureOverview } from "@/lib/project-api";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/projects/[projectId]/overview/links
// ---------------------------------------------------------------------------
export async function GET(_req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const overview = await ensureOverview(projectId);
  const links = await prisma.overviewLink.findMany({
    where: { overviewId: overview.id },
    orderBy: { position: "asc" },
  });

  return NextResponse.json({ success: true, data: links });
}

// ---------------------------------------------------------------------------
// POST /api/projects/[projectId]/overview/links
// Body: { url, title? }
// ---------------------------------------------------------------------------
export async function POST(req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const url   = typeof body.url   === "string" ? body.url.trim()   : "";
  const title = typeof body.title === "string" ? body.title.trim() : null;
  if (!url) return NextResponse.json({ error: "url is required" }, { status: 400 });

  const overview = await ensureOverview(projectId);

  const max = await prisma.overviewLink.aggregate({
    where: { overviewId: overview.id },
    _max: { position: true },
  });

  const link = await prisma.overviewLink.create({
    data: {
      overviewId: overview.id,
      url,
      title,
      position: (max._max.position ?? -1) + 1,
    },
  });

  return NextResponse.json({ success: true, data: link }, { status: 201 });
}
