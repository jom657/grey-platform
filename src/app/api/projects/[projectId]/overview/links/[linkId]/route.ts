import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess } from "@/lib/project-api";

interface RouteContext {
  params: Promise<{ projectId: string; linkId: string }>;
}

// ---------------------------------------------------------------------------
// PATCH /api/projects/[projectId]/overview/links/[linkId]
// Body: { url?, title? }
// ---------------------------------------------------------------------------
export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const { projectId, linkId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const link = await prisma.overviewLink.findUnique({
    where: { id: linkId },
    include: { overview: { select: { projectId: true } } },
  });
  if (!link || link.overview.projectId !== projectId) {
    return NextResponse.json({ error: "Link not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const data: { url?: string; title?: string | null } = {};
  if (typeof body.url   === "string" && body.url.trim())   data.url   = body.url.trim();
  if ("title" in body) data.title = typeof body.title === "string" ? body.title.trim() || null : null;

  const updated = await prisma.overviewLink.update({ where: { id: linkId }, data });
  return NextResponse.json({ success: true, data: updated });
}

// ---------------------------------------------------------------------------
// DELETE /api/projects/[projectId]/overview/links/[linkId]
// ---------------------------------------------------------------------------
export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  const { projectId, linkId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const link = await prisma.overviewLink.findUnique({
    where: { id: linkId },
    include: { overview: { select: { projectId: true } } },
  });
  if (!link || link.overview.projectId !== projectId) {
    return NextResponse.json({ error: "Link not found" }, { status: 404 });
  }

  await prisma.overviewLink.delete({ where: { id: linkId } });
  return NextResponse.json({ success: true });
}
