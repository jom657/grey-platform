import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { parseMedia } from "@/lib/blog/media";
import { fetchPreview } from "@/lib/photos/drive";

// GET /api/blog/posts/[id]/media/[n]: a body photo / graphic of a blog post as a
// JPEG, for the MagnetOS preview (client photos in Drive aren't public). Team
// users: any post. CLIENT users: only a draft shared with them, for their own
// linked, active project.

const CLIENT_STAGES = ["CLIENT_REVIEW", "CHANGES_REQUESTED", "APPROVED"];

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, n } = await params;
  const [user, post] = await Promise.all([
    prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } }),
    prisma.blogPost.findUnique({ where: { id }, select: { clientAccountId: true, status: true, media: true } }),
  ]);
  if (!user || !post) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (user.role === "CLIENT") {
    const linked = await prisma.project.findFirst({
      where: {
        clientAccountId: post.clientAccountId,
        clientUsers: { some: { id: session.user.id } },
        clientAccount: { status: { not: "ARCHIVED" } },
      },
      select: { id: true },
    });
    if (!linked || !CLIENT_STAGES.includes(post.status)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const item = parseMedia(post.media).find((m) => m.n === Number(n));
  if (!item || item.kind === "video" || !item.driveFileId) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const jpeg = await fetchPreview(item.driveFileId, 1600, { clientAccountId: post.clientAccountId });
    return new NextResponse(new Uint8Array(jpeg), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" },
    });
  } catch {
    return NextResponse.json({ error: "Image unavailable" }, { status: 502 });
  }
}
