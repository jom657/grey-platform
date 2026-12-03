import sharp from "sharp";
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { runForToken } from "@/lib/video-editor/run";
import { fetchFullImage } from "@/lib/photos/drive";
import { streamDriveFile } from "@/lib/video-editor/drive-stream";
import { videoProjectOwner } from "@/lib/video-editor/owner";

// GET /api/video/runs/[runId]/sources/[fileId]?t=<run token>
// The sidecar's video editor agent downloads the project's sources here: only the
// project's included files, only while the run is running, only with its token.
// Images come back as JPEG with all camera metadata (GPS) dropped; video/audio are
// streamed from Drive as-is (Range supported, never buffered).

export const maxDuration = 300;

export async function GET(req: Request, { params }: { params: Promise<{ runId: string; fileId: string }> }) {
  const { runId, fileId } = await params;
  const run = await runForToken(runId, new URL(req.url).searchParams.get("t"));
  if (!run) return NextResponse.json({ error: "Invalid or expired run link" }, { status: 403 });
  const source = await prisma.videoSource.findFirst({ where: { projectId: run.projectId, driveFileId: fileId, included: true } });
  if (!source) return NextResponse.json({ error: "Not one of this project's sources" }, { status: 404 });
  const owner = await videoProjectOwner(run.projectId);
  if (source.kind !== "IMAGE") return streamDriveFile(fileId, req, owner);
  try {
    const jpeg = await sharp(await fetchFullImage(fileId, owner))
      .rotate()
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    return new NextResponse(new Uint8Array(jpeg), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: `Photo unavailable: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }
}
