import { NextResponse } from "next/server";
import { portalAuth } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant/db";
import { parseMedia } from "@/lib/blog/media";
import { agencyHasContentTool } from "@/lib/blog/content-feature";
import { fetchPreview } from "@/lib/photos/drive";

// GET /portal/tools/content/media/[postId]/[n]: a body photo / graphic of one of the agency's blog
// posts as a JPEG ("featured" = the featured image), for the portal review panel. Client photos in
// Drive aren't public. The post is found through the agency's tenant db (ACTIVE clients only).

export async function GET(_req: Request, { params }: { params: Promise<{ postId: string; n: string }> }) {
  const me = await portalAuth();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { postId, n } = await params;
  const post = await tenantDb(me.agencyId).blogPost.findFirst({
    where: { id: postId, clientAccount: { status: "ACTIVE" } },
    select: { clientAccountId: true, media: true, imageDriveFileId: true },
  });
  if (!post) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!(await agencyHasContentTool(me.agencyId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let fileId: string | null = null;
  if (n === "featured") fileId = post.imageDriveFileId;
  else {
    const item = parseMedia(post.media).find((m) => m.n === Number(n));
    if (item && item.kind !== "video") fileId = item.driveFileId ?? null;
  }
  if (!fileId) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const jpeg = await fetchPreview(fileId, 1600, { clientAccountId: post.clientAccountId });
    return new NextResponse(new Uint8Array(jpeg), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" },
    });
  } catch {
    return NextResponse.json({ error: "Image unavailable" }, { status: 502 });
  }
}
