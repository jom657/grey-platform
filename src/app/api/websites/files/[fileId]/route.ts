import { NextResponse } from "next/server";
import { asksInline, attachmentHeaders } from "@/lib/http/attachment";
import prisma from "@/lib/prisma";
import { websiteUser } from "@/lib/websites/access";

export const dynamic = "force-dynamic";

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

// Downloads one file of a website build, for our team only: anyone else and an unknown file both 404.
export async function GET(req: Request, ctx: { params: Promise<{ fileId: string }> }) {
  if (!(await websiteUser())) return notFound();
  const { fileId } = await ctx.params;
  if (!fileId || fileId.length > 64) return notFound();
  const file = await prisma.websiteFile.findUnique({ where: { id: fileId }, select: { name: true, mimeType: true, data: true } });
  if (!file) return notFound();

  const body = new Uint8Array(file.data);
  return new Response(body, {
    headers: attachmentHeaders({ name: file.name, mimeType: file.mimeType, size: body.byteLength }, asksInline(req)),
  });
}
