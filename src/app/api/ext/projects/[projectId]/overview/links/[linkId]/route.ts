import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string; linkId: string }>;
}

async function resolveLink(linkId: string, projectId: string) {
  const link = await prisma.overviewLink.findUnique({
    where: { id: linkId },
    include: { overview: { select: { projectId: true } } },
  });
  if (!link || link.overview.projectId !== projectId) return null;
  return link;
}

// ---------------------------------------------------------------------------
// PATCH /api/ext/projects/[projectId]/overview/links/[linkId]
// Body: { url?, title? }
// ---------------------------------------------------------------------------
export async function PATCH(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, linkId } = await params;

  const link = await resolveLink(linkId, projectId);
  if (!link) {
    return NextResponse.json({ success: false, error: "Link not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const data: { url?: string; title?: string | null } = {};
  if (typeof body.url === "string" && body.url.trim()) data.url = body.url.trim();
  if ("title" in body) data.title = typeof body.title === "string" ? body.title.trim() || null : null;

  const updated = await prisma.overviewLink.update({ where: { id: linkId }, data });

  return NextResponse.json({ success: true, data: updated });
}

// ---------------------------------------------------------------------------
// DELETE /api/ext/projects/[projectId]/overview/links/[linkId]
// ---------------------------------------------------------------------------
export async function DELETE(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, linkId } = await params;

  const link = await resolveLink(linkId, projectId);
  if (!link) {
    return NextResponse.json({ success: false, error: "Link not found" }, { status: 404 });
  }

  await prisma.overviewLink.delete({ where: { id: linkId } });

  return NextResponse.json({ success: true, data: { deleted: linkId } });
}
