import { NextResponse } from "next/server";
import { searchClientDrive } from "@/lib/video-editor/client-drive";
import { withClientDrive } from "@/lib/video-editor/client-drive-route";

// GET /api/video/runs/[runId]/drive/search?t=<run token>&q=<words>
// Photos/videos/audio whose name contains the words, only inside the client's Drive (≤ 50).

export async function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  return withClientDrive(req, runId, async ({ api, rootId }) =>
    NextResponse.json({ files: await searchClientDrive(api, rootId, new URL(req.url).searchParams.get("q") ?? "") })
  );
}
