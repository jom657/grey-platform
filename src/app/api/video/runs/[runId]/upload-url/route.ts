import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { runForToken } from "@/lib/video-editor/run";
import { createResumableUpload } from "@/lib/video-editor/drive-upload";
import { UPLOAD_KINDS, versionFileName, type UploadKind } from "@/lib/video-editor/versions";

// POST /api/video/runs/[runId]/upload-url?t=<run token>  {kind, mimeType, size}
// Opens a Drive resumable upload in the project's output folder and returns its URL;
// the agent PUTs the bytes straight to Google, then registers the version.

const MB = 1024 * 1024;
const MAX_BYTES: Record<UploadKind, number> = {
  draft: 2048 * MB,
  final: 2048 * MB,
  thumb: 20 * MB,
  contact_sheet: 20 * MB,
  backup: 500 * MB,
};

export async function POST(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const run = await runForToken(runId, new URL(req.url).searchParams.get("t"));
  if (!run) return NextResponse.json({ error: "Invalid or expired run link" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { kind?: string; mimeType?: string; size?: number };
  const kind = body.kind as UploadKind;
  if (!UPLOAD_KINDS.includes(kind)) return NextResponse.json({ error: `kind must be one of ${UPLOAD_KINDS.join(", ")}` }, { status: 400 });
  const size = Number(body.size);
  if (!(size > 0)) return NextResponse.json({ error: "size (bytes) is required" }, { status: 400 });
  if (size > MAX_BYTES[kind])
    return NextResponse.json({ error: `${kind} is over ${MAX_BYTES[kind] / MB} MB: re-encode smaller (e.g. -crf 24)` }, { status: 400 });
  if (typeof body.mimeType !== "string" || !body.mimeType) return NextResponse.json({ error: "mimeType is required" }, { status: 400 });

  const [project, latest] = await Promise.all([
    prisma.videoProject.findUnique({ where: { id: run.projectId } }),
    prisma.videoVersion.findFirst({ where: { projectId: run.projectId }, orderBy: { number: "desc" } }),
  ]);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  const name = versionFileName(project.title, (latest?.number ?? 0) + 1, kind);
  try {
    const uploadUrl = await createResumableUpload(project.outputDriveFolderId, name, body.mimeType, size, { clientAccountId: project.clientAccountId });
    return NextResponse.json({ uploadUrl, name });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
