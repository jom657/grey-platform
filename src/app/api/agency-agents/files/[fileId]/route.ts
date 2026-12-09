import { NextResponse } from "next/server";
import { portalAuth } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant/db";
import { isAgentFileName } from "@/lib/agency-agents/mcp/propose-tools";

export const dynamic = "force-dynamic";

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

/**
 * `attachment` with a quoted `filename` only for names in the agent file charset (letters, numbers,
 * `.`, `-`, `_`), else "file"; the real name goes in `filename*` percent-encoded, so no stored name
 * can break out of the header.
 */
function attachmentDisposition(name: string): string {
  const plain = isAgentFileName(name) ? name : "file";
  const encoded = encodeURIComponent(name).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

// Downloads one file an agency agent run stored (Plan 5, Task 6), for agency staff and the team
// working in that agency's portal (read-only viewers included). The file is found through
// tenantDb(portal agency), via its chat: another agency's file, a missing one and a CLIENT session
// (portalAuth() is null) all 404. Always an attachment, never sniffed or cached.
export async function GET(_req: Request, ctx: { params: Promise<{ fileId: string }> }) {
  const me = await portalAuth();
  if (!me) return notFound();
  const { fileId } = await ctx.params;
  if (!fileId) return notFound();

  const file = await tenantDb(me.agencyId).agentFile.findFirst({
    where: { id: fileId },
    select: { name: true, mimeType: true, data: true },
  });
  if (!file) return notFound();

  const body = new Uint8Array(file.data);
  return new Response(body, {
    headers: {
      "Content-Type": MIME.test(file.mimeType) ? file.mimeType : "application/octet-stream",
      "Content-Disposition": attachmentDisposition(file.name),
      "Content-Length": String(body.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
