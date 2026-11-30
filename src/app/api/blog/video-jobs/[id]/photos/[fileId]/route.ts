import sharp from "sharp";
import { NextResponse } from "next/server";
import { jobForToken } from "@/lib/blog/video/job";
import { fetchFullImage } from "@/lib/photos/drive";

// GET /api/blog/video-jobs/[id]/photos/[fileId]?t=<job token>
// The sidecar's video agent downloads the job's photos here. Only photos listed on
// the job, only while it is rendering, only with its token. Returned as a JPEG with
// every bit of camera metadata (customer GPS) dropped.

export async function GET(req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const { id, fileId } = await params;
  const job = await jobForToken(id, new URL(req.url).searchParams.get("t"));
  if (!job) return NextResponse.json({ error: "Invalid or expired job link" }, { status: 403 });
  const allowed = Array.isArray(job.photoIds) ? (job.photoIds as string[]) : [];
  if (!allowed.includes(fileId)) return NextResponse.json({ error: "Not one of this job's photos" }, { status: 404 });
  try {
    const jpeg = await sharp(await fetchFullImage(fileId, { clientAccountId: job.clientAccountId }))
      .rotate()
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    return new NextResponse(new Uint8Array(jpeg), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: `Photo unavailable: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }
}
