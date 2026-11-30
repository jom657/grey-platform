// Shared guard for the run-scoped client Drive routes (/api/video/runs/[runId]/drive/*):
// valid run token, a project with a client Drive folder, and the per-run call cap.
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { runForToken } from "@/lib/video-editor/run";
import { ClientDriveError, countDriveCall, driveApi, DRIVE_CALL_CAP, type DriveApi } from "@/lib/video-editor/client-drive";
import { DriveAccountError, getClientDrive, type ClientDrive } from "@/lib/platform/client-drive";

export type ClientDriveCtx = { runId: string; projectId: string; rootId: string; token: string; api: DriveApi; drive: ClientDrive };

export async function withClientDrive(req: Request, runId: string, handler: (ctx: ClientDriveCtx) => Promise<Response>): Promise<Response> {
  const token = new URL(req.url).searchParams.get("t");
  const run = await runForToken(runId, token);
  if (!run) return NextResponse.json({ error: "Invalid or expired run link" }, { status: 403 });
  const project = await prisma.videoProject.findUnique({ where: { id: run.projectId }, select: { clientDriveFolderId: true, clientAccountId: true } });
  if (!project?.clientDriveFolderId) return NextResponse.json({ error: "This project has no client Drive to search" }, { status: 404 });
  if (!(await countDriveCall(run.id)))
    return NextResponse.json({ error: `Drive browsing limit reached for this run (${DRIVE_CALL_CAP} calls). Use the files you have.` }, { status: 429 });
  try {
    // House clients: env Drive. Agency clients: the grey account's, or refused.
    const drive = await getClientDrive({ clientAccountId: project.clientAccountId }, project.clientDriveFolderId);
    return await handler({ runId: run.id, projectId: run.projectId, rootId: project.clientDriveFolderId, token: token!, api: driveApi(drive), drive });
  } catch (e) {
    if (e instanceof DriveAccountError) return NextResponse.json({ error: e.message }, { status: 503 });
    if (e instanceof ClientDriveError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: `Drive error: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }
}
