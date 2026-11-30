import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { runForToken } from "@/lib/video-editor/run";
import { resolveClientBrand } from "@/lib/video-editor/brand";
import { fetchLogoPng } from "@/lib/video-editor/logo-fetch";

// GET /api/video/runs/[runId]/brand/logo?t=<run token>
// The client's logo as a PNG for the template's end card (≤ 1200 px). MagnetOS fetches
// it (client sites often show the sidecar a captcha). 404 = no usable logo: the agent
// falls back to the business-name wordmark.

export async function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const run = await runForToken(runId, new URL(req.url).searchParams.get("t"));
  if (!run) return NextResponse.json({ error: "Invalid or expired run link" }, { status: 403 });
  const project = await prisma.videoProject.findUnique({ where: { id: run.projectId }, select: { clientAccountId: true } });
  if (!project?.clientAccountId) return NextResponse.json({ error: "This project has no client" }, { status: 404 });
  const brand = await resolveClientBrand(project.clientAccountId);
  const png = brand.logoUrl ? await fetchLogoPng(brand.logoUrl, { clientAccountId: project.clientAccountId }) : null;
  if (!png) return NextResponse.json({ error: "No usable logo" }, { status: 404 });
  return new NextResponse(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
}
