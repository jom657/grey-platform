import { NextResponse } from "next/server";
import { publicAppUrl } from "@/lib/app-url";
import { pickClientFile } from "@/lib/video-editor/client-drive";
import { withClientDrive } from "@/lib/video-editor/client-drive-route";

// POST /api/video/runs/[runId]/drive/pick?t=<run token>  { "fileId": "<drive id>" }
// Adds a client photo/video/audio to the project's sources (within the source caps)
// and answers its download URL (the normal sources route: EXIF dropped, Range ok).

export async function POST(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  return withClientDrive(req, runId, async ({ api, rootId, projectId, token }) => {
    const body = (await req.json().catch(() => null)) as { fileId?: unknown } | null;
    const fileId = typeof body?.fileId === "string" ? body.fileId.trim() : "";
    if (!/^[\w-]{10,}$/.test(fileId)) return NextResponse.json({ error: "Send { fileId } from a list or search result" }, { status: 400 });
    const picked = await pickClientFile(api, { projectId, rootId, fileId });
    return NextResponse.json({
      ...picked,
      url: `${publicAppUrl().replace(/\/$/, "")}/api/video/runs/${runId}/sources/${encodeURIComponent(picked.driveFileId)}?t=${token}`,
    });
  });
}
