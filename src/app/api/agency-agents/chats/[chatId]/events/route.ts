import { NextResponse } from "next/server";
import { portalAuth } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant/db";
import { subscribeRun, unsubscribeRun, type RunSink } from "@/lib/agents/skills/run-broadcaster";
import { chatChannel, type ChatEvent } from "@/lib/agency-agents/chat-events";

export const dynamic = "force-dynamic";

const PING_MS = 25_000;

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

// SSE stream of one agent chat's events (Plan 5, Task 5), for agency staff and the team working in
// that agency's portal (read-only viewers included). The chat is looked up through
// tenantDb(portal agency): another agency's chat and a missing one both 404. The first event is a
// snapshot of the latest reply, then the run's events; a `: ping` comment every 25 s keeps proxies
// from closing the connection. In-memory broadcaster: relies on the worker and this route sharing
// one process (single Railway instance); the chat panel reloads the chat when a run ends.
export async function GET(_req: Request, ctx: { params: Promise<{ chatId: string }> }) {
  const me = await portalAuth();
  if (!me) return notFound();
  const { chatId } = await ctx.params;
  if (!chatId) return notFound();

  const db = tenantDb(me.agencyId);
  const chat = await db.agentChat.findFirst({ where: { id: chatId }, select: { id: true } });
  if (!chat) return notFound();
  const latest = await db.agentChatMessage.findFirst({
    where: { chatId, role: "ASSISTANT" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { status: true, content: true },
  });
  const snapshot: ChatEvent = { type: "snapshot", status: latest?.status ?? "", content: latest?.content ?? "" };

  const encoder = new TextEncoder();
  const channel = chatChannel(chatId);
  let sink: RunSink | null = null;
  let ping: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (ping) clearInterval(ping);
    ping = null;
    if (sink) unsubscribeRun(channel, sink);
    sink = null;
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(snapshot)}\n\n`));
      sink = { enqueue: (chunk) => controller.enqueue(chunk) };
      subscribeRun(channel, sink);
      ping = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          stop();
        }
      }, PING_MS);
    },
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
