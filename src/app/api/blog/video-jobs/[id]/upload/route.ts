import { NextResponse } from "next/server";
import { deliverBlogVideo, jobForToken } from "@/lib/blog/video/job";
import { parseVideoMeta } from "@/lib/blog/video/lint";

// POST /api/blog/video-jobs/[id]/upload?t=<job token>  (multipart: video, thumbnail, meta)
// The video agent's delivery step. MagnetOS checks the caption, puts the files in the
// client's Drive "Media/Edited Videos" (+ Thumbnails) and marks the job READY. A 422
// lists what to fix; the agent fixes it and uploads again (the token stays valid
// until a successful upload).

export const maxDuration = 300;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await jobForToken(id, new URL(req.url).searchParams.get("t"));
  if (!job) return NextResponse.json({ ok: false, error: "Invalid or expired job link" }, { status: 403 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Send multipart/form-data with video, thumbnail and meta" }, { status: 400 });
  }
  const video = form.get("video");
  const thumbnail = form.get("thumbnail");
  if (!(video instanceof Blob) || !(thumbnail instanceof Blob))
    return NextResponse.json({ ok: false, error: "video and thumbnail files are required" }, { status: 400 });

  let meta;
  try {
    meta = parseVideoMeta(form.get("meta"));
  } catch {
    return NextResponse.json({ ok: false, error: "meta must be JSON: {title, caption, hashtags, template, contentType, notes, sources}" }, { status: 400 });
  }

  try {
    const r = await deliverBlogVideo(
      job,
      { video: Buffer.from(await video.arrayBuffer()), thumbnail: Buffer.from(await thumbnail.arrayBuffer()) },
      meta
    );
    if (!r.ok) return NextResponse.json({ ok: false, error: "Fix these and upload again", problems: r.problems }, { status: 422 });
    return NextResponse.json({ ok: true, driveUrl: r.driveUrl });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
