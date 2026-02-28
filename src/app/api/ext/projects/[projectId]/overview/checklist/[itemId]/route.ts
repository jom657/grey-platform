import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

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
// PATCH /api/ext/projects/[projectId]/overview/checklist/[itemId]
// Body: { title?, completed? }
// ---------------------------------------------------------------------------
export async function PATCH(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, itemId } = await params;

  const item = await resolveItem(itemId, projectId);
  if (!item) {
    return NextResponse.json({ success: false, error: "Checklist item not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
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
// DELETE /api/ext/projects/[projectId]/overview/checklist/[itemId]
// ---------------------------------------------------------------------------
export async function DELETE(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, itemId } = await params;

  const item = await resolveItem(itemId, projectId);
  if (!item) {
    return NextResponse.json({ success: false, error: "Checklist item not found" }, { status: 404 });
  }

  await prisma.overviewChecklistItem.delete({ where: { id: itemId } });

  return NextResponse.json({ success: true, data: { deleted: itemId } });
}
