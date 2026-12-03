import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { fetchPreview } from "@/lib/photos/drive";

// GET /api/blog/posts/[id]/video/thumbnail: the post's video thumbnail for the
// MagnetOS post panel (the Drive file isn't public). Team only.

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (!user || user.role === "CLIENT") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;
  const video = await prisma.blogVideo.findUnique({ where: { blogPostId: id }, select: { thumbDriveFileId: true, clientAccountId: true } });
  if (!video?.thumbDriveFileId) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const jpeg = await fetchPreview(video.thumbDriveFileId, 640, { clientAccountId: video.clientAccountId });
    return new NextResponse(new Uint8Array(jpeg), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=600" } });
  } catch {
    return NextResponse.json({ error: "Thumbnail unavailable" }, { status: 502 });
  }
}
