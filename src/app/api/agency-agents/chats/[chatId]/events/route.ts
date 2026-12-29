import { NextResponse } from "next/server";
import { portalAuth, portalViewerActive } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant/db";
import { eventStreamResponse } from "@/lib/agents/skills/event-stream";
import { chatChannel } from "@/lib/agency-agents/chat-events";
import { visibleWork } from "@/lib/agency-agents/visibility";

export const dynamic = "force-dynamic";

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

// SSE stream of one agent chat's events (Plan 5, Task 5), for agency staff and the team working in
// that agency's portal (read-only viewers included). The chat is looked up through
// tenantDb(portal agency) and the viewer's filter: another agency's chat, our team's own chat (for an
// agency user) and a missing one all 404. While it is open only the viewer is asked again
// (portalViewerActive): a chat's level never changes after it is created. The first event is a
// snapshot of the latest reply, then the run's events (eventStreamResponse).
export async function GET(req: Request, ctx: { params: Promise<{ chatId: string }> }) {
  const me = await portalAuth();
  if (!me) return notFound();
  const { chatId } = await ctx.params;
  if (!chatId) return notFound();

  const db = tenantDb(me.agencyId);
  const chat = await db.agentChat.findFirst({ where: { id: chatId, ...visibleWork(me) }, select: { id: true } });
  if (!chat) return notFound();

  return eventStreamResponse({
    channel: chatChannel(chatId),
    stillAllowed: () => portalViewerActive(me),
    signal: req.signal,
    snapshot: async () => {
      const latest = await db.agentChatMessage.findFirst({
        where: { chatId, role: "ASSISTANT" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { status: true, content: true },
      });
      return { type: "snapshot", status: latest?.status ?? "", content: latest?.content ?? "" };
    },
  });
}
