import { NextResponse } from "next/server";
import { portalAuth } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant/db";
import { visibleInChat } from "@/lib/agency-agents/visibility";
import { isLiveTeamImage } from "@/lib/agency-agents/chat-read";
import { asksInline, attachmentHeaders } from "@/lib/http/attachment";

export const dynamic = "force-dynamic";

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

// Downloads one file an agency agent run stored (Plan 5, Task 6), for agency staff and the team
// working in that agency's portal (read-only viewers included). The file is found through
// tenantDb(portal agency) and the viewer's filter, via its chat: another agency's file, a file of our
// team's own chat (for an agency user), a missing one and a CLIENT session (portalAuth() is null) all
// 404. The one exception is the image on a card of our team's live work (isLiveTeamImage, the same rule
// that shows the card). The headers, and what may open inline, are attachmentHeaders'.
export async function GET(req: Request, ctx: { params: Promise<{ fileId: string }> }) {
  const me = await portalAuth();
  if (!me) return notFound();
  const { fileId } = await ctx.params;
  if (!fileId) return notFound();

  const db = tenantDb(me.agencyId);
  const select = { name: true, mimeType: true, data: true } as const;
  const file =
    (await db.agentFile.findFirst({ where: { id: fileId, ...visibleInChat(me) }, select })) ??
    ((await isLiveTeamImage(db, fileId, me)) ? await db.agentFile.findFirst({ where: { id: fileId }, select }) : null);
  if (!file) return notFound();

  const body = new Uint8Array(file.data);
  return new Response(body, {
    headers: attachmentHeaders({ name: file.name, mimeType: file.mimeType, size: body.byteLength }, asksInline(req)),
  });
}
