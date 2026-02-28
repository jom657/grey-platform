import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess } from "@/lib/project-api";

interface RouteContext {
  params: Promise<{ projectId: string; itemId: string }>;
}

async function resolveItem(itemId: string, projectId: string) {
  const item = await prisma.overviewChecklistItem.findUnique({
    where: { id: itemId },
    include: { overview: { select: { projectId: true } } },
  });
  if (!item || item.overview.projectId !== projectId) return null;
  return item;
}

// ---------------------------------------------------------------------------
// PATCH /api/projects/[projectId]/overview/checklist/[itemId]
// Body: { completed?, title? }
// ---------------------------------------------------------------------------
export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const { projectId, itemId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const item = await resolveItem(itemId, projectId);
  if (!item) return NextResponse.json({ error: "Item not found" }, { status: 404 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const data: { completed?: boolean; title?: string } = {};
  if (typeof body.completed === "boolean") data.completed = body.completed;
  if (typeof body.title === "string" && body.title.trim()) data.title = body.title.trim();

  const updated = await prisma.overviewChecklistItem.update({
    where: { id: itemId },
    data,
  });

  return NextResponse.json({ success: true, data: updated });
}

// ---------------------------------------------------------------------------
// DELETE /api/projects/[projectId]/overview/checklist/[itemId]
// ---------------------------------------------------------------------------
export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  const { projectId, itemId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const item = await resolveItem(itemId, projectId);
  if (!item) return NextResponse.json({ error: "Item not found" }, { status: 404 });

  await prisma.overviewChecklistItem.delete({ where: { id: itemId } });

  return NextResponse.json({ success: true });
}
