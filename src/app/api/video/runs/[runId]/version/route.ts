import { NextResponse } from "next/server";
import { runForToken } from "@/lib/video-editor/run";
import { registerVersion } from "@/lib/video-editor/versions";
import { adoptIfPending } from "@/lib/blog/qa-video";

// POST /api/video/runs/[runId]/version?t=<run token>
// {driveFileId, thumbDriveFileId, contactSheetDriveFileId?, backupDriveFileId?,
//  durationSec, width, height, notes?, decisions?}
// Records the version once its files are in the project's Drive folder. A 400 lists
// what to fix; the agent fixes it and registers again.

export async function POST(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const run = await runForToken(runId, new URL(req.url).searchParams.get("t"));
  if (!run) return NextResponse.json({ error: "Invalid or expired run link" }, { status: 403 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, problems: ["Send a JSON body"] }, { status: 400 });
  const r = await registerVersion(run, body);
  // A blog post waiting for this FINAL gets it (Drive copy: not awaited, never fails the agent's call).
  if (r.ok) void adoptIfPending(run.id, r.versionId);
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
