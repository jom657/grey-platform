// GET /api/blog/public-media/[token]
// The one file a signed token names, for Meta to download: a blog Short (MP4,
// Range-aware), a post's featured image (JPEG) or a client social post's image
// (JPEG, kind `social`, W3 Task 9). No session: the 1-hour token
// is the auth (src/lib/meta/public-media.ts).
import prisma from "@/lib/prisma";
import { verifyMediaToken } from "@/lib/meta/public-media";
import { featuredImageJpeg } from "@/lib/meta/image";
import { streamDriveFile } from "@/lib/video-editor/drive-stream";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const t = verifyMediaToken((await params).token);
  if (!t) return notFound();

  if (t.kind === "video") {
    const v = await prisma.blogVideo.findUnique({ where: { id: t.id }, select: { driveFileId: true, status: true, clientAccountId: true } });
    if (!v?.driveFileId || v.status !== "READY") return notFound();
    return streamDriveFile(v.driveFileId, req, { clientAccountId: v.clientAccountId });
  }

  const post =
    t.kind === "social"
      ? await prisma.clientSocialPost.findUnique({ where: { id: t.id }, select: { imageDriveFileId: true, clientAccountId: true } })
      : await prisma.blogPost.findUnique({ where: { id: t.id }, select: { imageDriveFileId: true, clientAccountId: true } });
  if (!post?.imageDriveFileId) return notFound();
  const bytes = await featuredImageJpeg(post.imageDriveFileId, { clientAccountId: post.clientAccountId });
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
}
