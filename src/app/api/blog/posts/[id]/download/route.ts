import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { postToDocx, postToHtmlDocument, postToMarkdown } from "@/lib/blog/export";
import { parseMedia, renderBlogHtml } from "@/lib/blog/media";
import { renderDesignedPost } from "@/lib/blog/template/post";

// GET /api/blog/posts/[id]/download?format=docx|md|html — team only (CLIENT users get 403).

const TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  md: "text/markdown; charset=utf-8",
  html: "text/html; charset=utf-8",
} as const;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (!user || user.role === "CLIENT") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const format = new URL(req.url).searchParams.get("format") ?? "docx";
  if (!(format in TYPES)) return NextResponse.json({ error: "format must be docx, md or html" }, { status: 400 });

  const { id } = await params;
  const post = await prisma.blogPost.findUnique({
    where: { id },
    select: {
      title: true,
      slug: true,
      keyword: true,
      metaDescription: true,
      html: true,
      media: true,
      doc: true,
      clientAccountId: true,
      reviewNotes: true,
      topicId: true,
      kind: true,
      localArea: true,
      clientAccount: { select: { businessName: true, agency: { select: { brandName: true } } } },
    },
  });
  if (!post) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const topic = post.topicId
    ? await prisma.blogTopic.findUnique({ where: { id: post.topicId }, select: { angle: true, serpScore: true } })
    : null;
  const media = parseMedia(post.media);
  // HTML download of a template post: the paste-ready designed body (as build.py outputs it;
  // body images appear once they're uploaded at publish). Otherwise: once published, the
  // body exactly as on WordPress; before that, placeholders.
  const designed =
    format === "html" ? await renderDesignedPost({ id, clientAccountId: post.clientAccountId, doc: post.doc, media: post.media, kind: post.kind, localArea: post.localArea }, "wordpress").catch(() => null) : null;
  const published = media.some((m) => m.kind !== "video" && m.wpUrl);
  const html =
    designed?.html ?? renderBlogHtml(post.html, media, published && format === "html" ? { mode: "wordpress" } : { mode: "text" });
  const data = {
    ...post,
    html,
    angle: topic?.angle ?? null,
    serpScore: topic?.serpScore ?? null,
    clientName: post.clientAccount.businessName,
    authorName: post.clientAccount.agency?.brandName ?? null,
  };

  const body =
    format === "docx" ? new Uint8Array(await postToDocx(data)) : format === "md" ? postToMarkdown(data) : postToHtmlDocument(data);
  return new NextResponse(body, {
    headers: {
      "Content-Type": TYPES[format as keyof typeof TYPES],
      "Content-Disposition": `attachment; filename="${post.slug || "blog-post"}.${format}"`,
      "Cache-Control": "no-store",
    },
  });
}
