import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess, ensureOverview } from "@/lib/project-api";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/projects/[projectId]/overview/files
// Lists all files attached to this project's overview.
// ---------------------------------------------------------------------------
export async function GET(_req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const overview = await ensureOverview(projectId);
  const files = await prisma.overviewFile.findMany({
    where: { overviewId: overview.id },
    orderBy: { createdAt: "asc" },
    include: { uploadedBy: { select: { id: true, name: true, email: true } } },
  });

  return NextResponse.json({ success: true, data: files });
}
