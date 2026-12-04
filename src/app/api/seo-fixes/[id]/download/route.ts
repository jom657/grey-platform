import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { postToDocx, postToHtmlDocument, postToMarkdown } from "@/lib/blog/export";
import { sanitizeBlogHtml } from "@/lib/blog/validate";
import type { RefreshDraft } from "@/lib/seo-autopilot/validate";

// GET /api/seo-fixes/[id]/download?format=docx|md|html — a REFRESH fix's
// rewritten sections, for pasting into the page. Team only (CLIENT users get 403).

const TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  md: "text/markdown; charset=utf-8",
  html: "text/html; charset=utf-8",
} as const;

const DATE_ADVICE: Record<RefreshDraft["dateAdvice"], string> = {
  "update-published": "Update the published date (over half the content is new).",
  "update-modified": "Add or update the “Last updated” date (20–50% new content).",
  keep: "Keep the original date (under 20% new content).",
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (!user || user.role === "CLIENT") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const format = new URL(req.url).searchParams.get("format") ?? "docx";
  if (!(format in TYPES)) return NextResponse.json({ error: "format must be docx, md or html" }, { status: 400 });

  const { id } = await params;
  const fix = await prisma.seoFix.findUnique({
    where: { id },
    select: { type: true, pageUrlRaw: true, query: true, draft: true, clientAccount: { select: { businessName: true, agency: { select: { brandName: true } } } } },
  });
  if (!fix || fix.type !== "REFRESH") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const d = fix.draft as unknown as RefreshDraft;

  let path = fix.pageUrlRaw;
  try {
    path = new URL(fix.pageUrlRaw).pathname;
  } catch {
    /* keep raw */
  }
  const slug = path.split("/").filter(Boolean).pop() || "home";
  const html = (d.sections ?? []).map((s) => `<h2>${esc(s.heading)}</h2>\n${sanitizeBlogHtml(s.html)}`).join("\n");
  const notes = [
    `Diagnosis: ${d.diagnosis}`,
    "",
    "Changes:",
    ...(d.changes ?? []).map((c) => `- ${c}`),
    "",
    `Date: ${DATE_ADVICE[d.dateAdvice] ?? d.dateAdvice}`,
    ...(d.rewriteInstead ? ["", "Recommendation: rewrite this as a new page instead of refreshing sections."] : []),
  ].join("\n");
  const data = {
    title: `Refresh: ${path}`,
    slug,
    keyword: fix.query ?? "",
    metaDescription: "",
    html,
    reviewNotes: notes,
    clientName: fix.clientAccount.businessName,
    authorName: fix.clientAccount.agency?.brandName ?? null,
  };

  const body =
    format === "docx" ? new Uint8Array(await postToDocx(data)) : format === "md" ? postToMarkdown(data) : postToHtmlDocument(data);
  return new NextResponse(body, {
    headers: {
      "Content-Type": TYPES[format as keyof typeof TYPES],
      "Content-Disposition": `attachment; filename="refresh-${slug}.${format}"`,
      "Cache-Control": "no-store",
    },
  });
}
