import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { runForToken } from "@/lib/video-editor/run";
import { streamDriveFile } from "@/lib/video-editor/drive-stream";
import { videoProjectOwner } from "@/lib/video-editor/owner";

// GET /api/video/runs/[runId]/backup?t=<run token>
// The project's latest composition backup (zip, no source media), used by the agent
// to restore a project folder the sidecar purged.

export const maxDuration = 300;

export async function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const run = await runForToken(runId, new URL(req.url).searchParams.get("t"));
  if (!run) return NextResponse.json({ error: "Invalid or expired run link" }, { status: 403 });
  const v = await prisma.videoVersion.findFirst({
    where: { projectId: run.projectId, backupDriveFileId: { not: null } },
    orderBy: { number: "desc" },
  });
  if (!v?.backupDriveFileId) return NextResponse.json({ error: "No backup yet" }, { status: 404 });
  return streamDriveFile(v.backupDriveFileId, req, await videoProjectOwner(run.projectId));
}
