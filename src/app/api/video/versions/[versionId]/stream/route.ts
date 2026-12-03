import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { streamDriveFile } from "@/lib/video-editor/drive-stream";
import { versionFileName } from "@/lib/video-editor/versions";

// GET /api/video/versions/[versionId]/stream?f=video|thumb|sheet[&download=1]
// The editor's player, thumbnails, contact sheets and downloads (team only),
// proxied from Drive with Range support.

export const maxDuration = 300;

export async function GET(req: Request, { params }: { params: Promise<{ versionId: string }> }) {
  const s = await rejectIfClient();
  if (!s.ok) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { versionId } = await params;
  const url = new URL(req.url);
  const f = url.searchParams.get("f") ?? "video";
  const v = await prisma.videoVersion.findUnique({ where: { id: versionId }, include: { project: { select: { title: true, clientAccountId: true } } } });
  if (!v) return NextResponse.json({ error: "Version not found" }, { status: 404 });
  const fileId = f === "thumb" ? v.thumbDriveFileId : f === "sheet" ? v.contactSheetDriveFileId : v.driveFileId;
  if (!fileId) return NextResponse.json({ error: "No such file for this version" }, { status: 404 });
  const kind = f === "thumb" ? "thumb" : f === "sheet" ? "contact_sheet" : v.kind === "FINAL" ? "final" : "draft";
  const download = url.searchParams.get("download") === "1" ? versionFileName(v.project.title, v.number, kind) : undefined;
  return streamDriveFile(fileId, req, { clientAccountId: v.project.clientAccountId }, { download });
}
