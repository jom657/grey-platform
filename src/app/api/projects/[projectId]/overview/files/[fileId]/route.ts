import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess } from "@/lib/project-api";
import { unlink } from "fs/promises";
import { existsSync } from "fs";
import path from "path";

interface RouteContext {
  params: Promise<{ projectId: string; fileId: string }>;
}

// ---------------------------------------------------------------------------
// DELETE /api/projects/[projectId]/overview/files/[fileId]
// Deletes the DB record and the local file if stored locally.
// ---------------------------------------------------------------------------
export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  const { projectId, fileId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const file = await prisma.overviewFile.findUnique({
    where: { id: fileId },
    include: { overview: { select: { projectId: true } } },
  });
  if (!file || file.overview.projectId !== projectId) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  // Delete local file if it exists
  if (file.storageType === "local") {
    const localPath = path.join(process.cwd(), "uploads", file.filename);
    if (existsSync(localPath)) {
      await unlink(localPath).catch(() => { /* ignore */ });
    }
  }

  await prisma.overviewFile.delete({ where: { id: fileId } });

  return NextResponse.json({ success: true });
}
