import { NextResponse } from "next/server";
import { portalAuth } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant/db";
import { visibleInChat } from "@/lib/agency-agents/visibility";
import { isLiveTeamImage } from "@/lib/agency-agents/chat-read";
import { isAgentFileName } from "@/lib/agency-agents/mcp/propose-tools";

export const dynamic = "force-dynamic";

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

/**
 * `attachment` with a quoted `filename` only for names in the agent file charset (letters, numbers,
 * `.`, `-`, `_`), else "file"; the real name goes in `filename*` percent-encoded, so no stored name
 * can break out of the header.
 */
function attachmentDisposition(name: string, kind: "attachment" | "inline" = "attachment"): string {
  const plain = isAgentFileName(name) ? name : "file";
  const encoded = encodeURIComponent(name).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

// Downloads one file an agency agent run stored (Plan 5, Task 6), for agency staff and the team
// working in that agency's portal (read-only viewers included). The file is found through
// tenantDb(portal agency) and the viewer's filter, via its chat: another agency's file, a file of our
// team's own chat (for an agency user), a missing one and a CLIENT session (portalAuth() is null) all
// 404. The one exception is the image on a card of our team's live work (isLiveTeamImage, the same rule
// that shows the card). An attachment, never sniffed or cached; only `?inline=1` on a stored png, jpeg
// or webp is shown inline (so the chat can preview an image the agent made).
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

  const inline = new URL(req.url).searchParams.get("inline") === "1" && INLINE_TYPES.has(file.mimeType);
  const body = new Uint8Array(file.data);
  return new Response(body, {
    headers: {
      "Content-Type": MIME.test(file.mimeType) ? file.mimeType : "application/octet-stream",
      "Content-Disposition": attachmentDisposition(file.name, inline ? "inline" : "attachment"),
      "Content-Length": String(body.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
