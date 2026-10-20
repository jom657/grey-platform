import { NextResponse } from "next/server";
import { listClientFolder } from "@/lib/video-editor/client-drive";
import { withClientDrive } from "@/lib/video-editor/client-drive-route";

// GET /api/video/runs/[runId]/drive/list?t=<run token>[&folder=<id>]
// A folder of the project's client Drive: subfolders + photos/videos/audio only.
// No folder: the client's Media folder (else the client root).

export async function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  return withClientDrive(req, runId, async ({ api, rootId }) =>
    NextResponse.json(await listClientFolder(api, rootId, new URL(req.url).searchParams.get("folder")))
  );
}
